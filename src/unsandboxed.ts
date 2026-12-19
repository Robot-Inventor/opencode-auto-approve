import {
    type BackgroundWatchInput,
    type ToolResponse,
    type WatchBackground,
    backgroundToolResult,
    createBackgroundCommandManager,
    foregroundToolResult
} from "./unsandboxed-background";
import { CANCELLED_RESULT, type HostCommandHandle, startHostCommand } from "./host-command";
import {
    COMMAND_OUTPUT_CLEANUP_INTERVAL_MS,
    cleanupStaleCommandOutputs,
    createShellOutput,
    removeCommandOutput
} from "./host-command-output";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, NO_TIMEOUT_MS, parseInput, resolveTimeout } from "./unsandboxed-input";
import { type ReviewLog, attachReviewToError, withReviewMetadata } from "./review-log";
import type { Context } from "@opencode/plugin/promise/plugin";
import path from "node:path";
import { requestPermission } from "./unsandboxed-permission";
import { shellInvocation } from "./shell";

const TOOL_DESCRIPTION =
    "Execute a shell command directly on the host outside the sandbox. First try running the command with the sandboxed `shell` tool; use this tool only when the command cannot run inside the sandbox. The user must approve the request. You must provide a `reason` that explains both why the command is needed and what the command does in plain language; it is shown to the user when approval is required. Commands still running after their timeout move to the background. Background commands return immediately, and you will be notified when they complete.";

const TOOL_OPTIONS = {
    codemode: false
} as const;

const TOOL_INPUT_SCHEMA = {
    additionalProperties: false,
    properties: {
        background: {
            description:
                "Run the command in the background and return immediately (useful for dev servers and long-running builds). You do not need to use '&' at the end of the command when using this parameter. You will be notified when it completes. DO NOT poll for completion.",
            type: "boolean"
        },
        command: {
            description: "Shell command string to execute outside the sandbox",
            type: "string"
        },
        reason: {
            description:
                "A plain-language explanation, addressed to the user, of both why this command is needed and what the command actually does so the user can decide whether to approve it. Describe the command's concrete actions and their targets or effects without jargon, not just the goal or outcome. Write in the same language as the user's latest message. Example: \"May I remove the temporary files created during earlier testing?\"",
            type: "string"
        },
        timeout: {
            description: `Optional timeout in milliseconds. Foreground commands default to ${String(DEFAULT_TIMEOUT_MS)} and move to the background when it expires. Background commands have no timeout when omitted or 0 and are stopped when it expires. Capped at ${String(MAX_TIMEOUT_MS)}.`,
            minimum: NO_TIMEOUT_MS,
            type: "integer"
        },
        workdir: {
            description: "Working directory to execute the command in. Defaults to the current workspace directory.",
            type: "string"
        }
    },
    required: ["command", "reason"],
    type: "object"
} as const;

interface StartCommandInput {
    background: boolean;
    command: string;
    cwd: string;
    projectID: string;
    sessionID: string;
    signal: AbortSignal;
}

interface StartedCommand {
    handle: HostCommandHandle;
    shellID: string;
}

interface CommandRunInput {
    backgroundOnTimeout: boolean;
    handle: HostCommandHandle;
    shellID: string;
    signal: AbortSignal;
    timeoutMs: number;
    watch: WatchBackground;
    watchInput: BackgroundWatchInput;
}

const startUnsandboxedCommand = (input: StartCommandInput, shell: string): StartedCommand => {
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        AGENT: "1",
        AI_AGENT: process.env["AI_AGENT"] ?? "opencode",
        OPENCODE: "1",
        OPENCODE_SESSION_ID: input.sessionID
    };

    const invocation = shellInvocation(shell, input.command);
    const { outputPath, shellID } = createShellOutput(input.projectID);

    try {
        const handle = startHostCommand({
            args: invocation.args,
            cwd: input.cwd,
            env,
            outputPath,
            shell,
            signal: input.background ? null : input.signal,
            windowsVerbatimArguments: invocation.windowsVerbatimArguments
        });

        return {
            handle,
            shellID
        };
    } catch (error) {
        removeCommandOutput(outputPath);

        throw new Error(`Unable to execute command: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error
        });
    }
};

const runInBackground = (input: CommandRunInput): ToolResponse => {
    const timer =
        input.timeoutMs > NO_TIMEOUT_MS
            ? setTimeout(() => {
                  input.handle.timeout();
              }, input.timeoutMs)
            : null;

    input.watch(input.handle, timer, input.watchInput);

    return backgroundToolResult(input.handle, input.shellID, null);
};

const finishForegroundTimeout = async (input: CommandRunInput): Promise<ToolResponse> => {
    if (input.backgroundOnTimeout && !input.signal.aborted) {
        input.handle.detachSignal();
        input.watch(input.handle, null, input.watchInput);

        return backgroundToolResult(input.handle, input.shellID, input.timeoutMs);
    }

    if (!input.signal.aborted) {
        input.handle.timeout();
    }

    const result = await input.handle.result;

    return foregroundToolResult(result, input.timeoutMs);
};

const runInForeground = async (input: CommandRunInput): Promise<ToolResponse> => {
    const timeout: { timer: NodeJS.Timeout | null } = {
        timer: null
    };

    try {
        const timeoutOutcome =
            input.timeoutMs > NO_TIMEOUT_MS
                ? new Promise<"timeout">((resolve) => {
                      timeout.timer = setTimeout(() => {
                          resolve("timeout");
                      }, input.timeoutMs);
                  })
                : null;

        const outcome = await Promise.race([
            input.handle.result.then((result) => ({ result, type: "result" as const })),
            ...(timeoutOutcome === null ? [] : [timeoutOutcome.then(() => ({ type: "timeout" as const }))])
        ]);

        if (timeout.timer !== null) {
            clearTimeout(timeout.timer);
            timeout.timer = null;
        }

        if (outcome.type === "timeout") return await finishForegroundTimeout(input);

        return foregroundToolResult(outcome.result, input.timeoutMs);
    } catch (error) {
        if (timeout.timer !== null) {
            clearTimeout(timeout.timer);
        }

        input.handle.kill();
        removeCommandOutput(input.handle.outputPath);

        throw new Error(`Unable to execute command: ${error instanceof Error ? error.message : String(error)}`, {
            cause: error
        });
    }
};

const startOutputCleanup = (): (() => void) => {
    const timer = setInterval(() => {
        cleanupStaleCommandOutputs();
    }, COMMAND_OUTPUT_CLEANUP_INTERVAL_MS);

    timer.unref();
    cleanupStaleCommandOutputs();

    return (): void => {
        clearInterval(timer);
    };
};

const registerUnsandboxedShell = async (
    ctx: Context,
    resolveShell: () => string,
    reviewLog: ReviewLog
): Promise<{ dispose(): Promise<void> }> => {
    const workspace = path.resolve(ctx.location.directory);
    const background = createBackgroundCommandManager((input) => ctx.session.synthetic(input));

    const registration = await ctx.tool.transform((editor) => {
        editor.add({
            description: TOOL_DESCRIPTION,
            execute: async (input, context) => {
                const parsed = parseInput(input);
                const cwd = path.resolve(workspace, parsed.workdir ?? ".");
                const timeoutMs = resolveTimeout(parsed.timeout, parsed.background);

                if (parsed.background && typeof context.automation !== "undefined") {
                    throw new Error("Background execution is not available in automations.");
                }

                const shell = resolveShell();

                try {
                    await requestPermission({
                        command: parsed.command,
                        context,
                        ctx,
                        cwd,
                        reason: parsed.reason,
                        shell,
                        workspace
                    });

                    if (context.signal.aborted) {
                        return withReviewMetadata(
                            foregroundToolResult(CANCELLED_RESULT, timeoutMs),
                            reviewLog.take(context.sessionID, context.id)
                        );
                    }

                    const started = startUnsandboxedCommand(
                        {
                            background: parsed.background,
                            command: parsed.command,
                            cwd,
                            projectID: ctx.location.project.id,
                            sessionID: context.sessionID,
                            signal: context.signal
                        },
                        shell
                    );

                    const watchInput: BackgroundWatchInput = {
                        command: parsed.command,
                        sessionID: context.sessionID,
                        shellID: started.shellID,
                        timeoutMs
                    };

                    const runInput: CommandRunInput = {
                        backgroundOnTimeout: typeof context.automation === "undefined",
                        handle: started.handle,
                        shellID: started.shellID,
                        signal: context.signal,
                        timeoutMs,
                        watch: background.watch,
                        watchInput
                    };

                    const result = parsed.background ? runInBackground(runInput) : await runInForeground(runInput);

                    return withReviewMetadata(result, reviewLog.take(context.sessionID, context.id));
                } catch (error) {
                    throw attachReviewToError(error, reviewLog.take(context.sessionID, context.id));
                }
            },
            input: TOOL_INPUT_SCHEMA,
            name: "shell_unsandboxed",
            options: TOOL_OPTIONS
        });
    });

    const stopOutputCleanup = startOutputCleanup();

    return {
        dispose: async (): Promise<void> => {
            stopOutputCleanup();
            background.dispose();
            await registration.dispose();
        }
    };
};

export { registerUnsandboxedShell };
