import { type CommandResult, formatCommandResult, runHostCommand } from "./host-command.js";
import type { Context } from "@opencode/plugin/promise/plugin";
import path from "node:path";
import { shellInvocation } from "./shell.js";
import { type } from "arktype";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const DEFAULT_TIMEOUT_MINUTES = 2;
const MAX_TIMEOUT_MINUTES = 10;
const DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_TIMEOUT_MS = MAX_TIMEOUT_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const NO_TIMEOUT_MS = 0;

const inputSchema = type({
    command: "string",
    "timeout?": "number.integer >= 0",
    "workdir?": "string"
});

interface UnsandboxedInput {
    command: string;
    timeout: number | null;
    workdir: string | null;
}

const parseInput = (input: unknown): UnsandboxedInput => {
    const parsed = inputSchema.assert(input);

    return {
        command: parsed.command,
        timeout: parsed.timeout ?? null,
        workdir: parsed.workdir ?? null
    };
};

const resolveTimeout = (timeout: number | null): number =>
    timeout === null || timeout === NO_TIMEOUT_MS ? DEFAULT_TIMEOUT_MS : Math.min(timeout, MAX_TIMEOUT_MS);

const registerUnsandboxedShell = async (
    ctx: Context,
    resolveShell: () => string
): Promise<{ dispose(): Promise<void> }> => {
    const workspace = path.resolve(ctx.location.directory);

    return ctx.tool.transform((editor) => {
        editor.add({
            description:
                "Execute a shell command directly on the host outside the sandbox. Use this only when the command cannot run inside the sandbox. The user must approve the request.",
            execute: async (input, context) => {
                const parsed = parseInput(input);
                const cwd = path.resolve(workspace, parsed.workdir ?? ".");
                const timeoutMs = resolveTimeout(parsed.timeout);

                await ctx.permission.assert({
                    action: "shell_unsandboxed",
                    agent: context.agent,
                    metadata: {
                        command: parsed.command,
                        workdir: cwd
                    },
                    resources: [parsed.command],
                    sessionID: context.sessionID,
                    source: {
                        id: context.id,
                        messageID: context.messageID,
                        type: "tool"
                    }
                });

                const shell = resolveShell();
                const env: NodeJS.ProcessEnv = {
                    ...process.env,
                    AGENT: "1",
                    AI_AGENT: process.env["AI_AGENT"] ?? "opencode",
                    OPENCODE: "1",
                    OPENCODE_SESSION_ID: context.sessionID
                };

                const invocation = shellInvocation(shell, parsed.command);

                const execute = async (): Promise<CommandResult> => {
                    try {
                        return await runHostCommand({
                            args: invocation.args,
                            cwd,
                            env,
                            shell,
                            signal: context.signal,
                            timeoutMs,
                            windowsVerbatimArguments: invocation.windowsVerbatimArguments
                        });
                    } catch (error) {
                        throw new Error(
                            `Unable to execute command: ${error instanceof Error ? error.message : String(error)}`,
                            { cause: error }
                        );
                    }
                };

                const result = await execute();

                return {
                    content: formatCommandResult(result, timeoutMs),
                    metadata: {
                        cancelled: result.cancelled,
                        exitCode: result.exitCode,
                        signal: result.signal,
                        timedOut: result.timedOut,
                        truncated: result.truncated
                    }
                };
            },
            input: {
                additionalProperties: false,
                properties: {
                    command: {
                        description: "Shell command string to execute outside the sandbox",
                        type: "string"
                    },
                    timeout: {
                        description: `Optional timeout in milliseconds. 0 or omitted uses the default of ${String(DEFAULT_TIMEOUT_MS)}, capped at ${String(MAX_TIMEOUT_MS)}.`,
                        minimum: NO_TIMEOUT_MS,
                        type: "integer"
                    },
                    workdir: {
                        description:
                            "Working directory to execute the command in. Defaults to the current workspace directory.",
                        type: "string"
                    }
                },
                required: ["command"],
                type: "object"
            },
            name: "shell_unsandboxed"
        });
    });
};

export { registerUnsandboxedShell };
