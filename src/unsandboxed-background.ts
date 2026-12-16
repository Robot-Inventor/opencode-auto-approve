import { type CommandResult, type HostCommandHandle, formatCommandResult } from "./host-command.js";
import { removeCommandOutput } from "./host-command-output.js";

const MILLISECONDS_PER_SECOND = 1000;

const BACKGROUND_INSTRUCTION =
    "You will be notified automatically when the command finishes. The notification will include the command's output. Unless the user explicitly asks otherwise, DO NOT poll for completion, even if you need the final result to continue. Repeatedly sleeping and reading or searching the output file is polling, not useful work. You may read the current output if it lets you do useful work now, but do not repeatedly check it while waiting for the command to finish. Keep working on anything that does not depend on the result. If you have nothing else to do, end your response; you will be resumed automatically when the command finishes.";

type JsonMetadataValue = boolean | null | number | string;

interface ToolResponse {
    content: string;
    metadata: Record<string, JsonMetadataValue>;
}

interface BackgroundWatchInput {
    command: string;
    sessionID: string;
    shellID: string;
    timeoutMs: number;
}

interface BackgroundNotification {
    description: string;
    metadata: Record<string, JsonMetadataValue>;
    sessionID: string;
    text: string;
}

type SendSynthetic = (input: BackgroundNotification) => Promise<unknown>;

type WatchBackground = (handle: HostCommandHandle, timer: NodeJS.Timeout | null, input: BackgroundWatchInput) => void;

interface BackgroundCommandManager {
    dispose(): void;
    watch: WatchBackground;
}

const backgroundToolResult = (
    handle: HostCommandHandle,
    shellID: string,
    movedAfterTimeoutMs: number | null
): ToolResponse => {
    const lines = [
        `Command moved to the background (shell ID: ${shellID}).`,
        ...(handle.pid === null ? [] : [`PID: ${String(handle.pid)}`]),
        `Output is streaming to: ${handle.outputPath}`
    ];

    if (movedAfterTimeoutMs !== null) {
        lines.push(
            "",
            `The command did not finish within its timeout of ${String(movedAfterTimeoutMs / MILLISECONDS_PER_SECOND)} seconds and was moved to the background. Do not start another copy while it is running.`
        );
    }

    const metadata: Record<string, JsonMetadataValue> = {
        cancelled: false,
        exitCode: null,
        fullOutputPath: handle.outputPath,
        shellID,
        signal: null,
        status: "running",
        timedOut: false,
        truncated: false
    };

    if (handle.pid !== null) {
        metadata["pid"] = handle.pid;
    }

    return {
        content: `${lines.join("\n")}\n\n${BACKGROUND_INSTRUCTION}`,
        metadata
    };
};

const foregroundToolResult = (result: CommandResult, timeoutMs: number): ToolResponse => ({
    content: formatCommandResult(result, timeoutMs),
    metadata: {
        cancelled: result.cancelled,
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        truncated: result.truncated
    }
});

const escapeNotificationText = (value: string): string =>
    value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const buildSuccessNotification = (input: BackgroundWatchInput, result: CommandResult): BackgroundNotification => {
    const state = result.cancelled ? "cancelled" : "completed";
    const text = formatCommandResult(result, input.timeoutMs);
    const metadata: Record<string, JsonMetadataValue> = {
        shellID: input.shellID,
        source: "shell_unsandboxed",
        state,
        truncated: result.truncated
    };

    if (result.exitCode !== null) {
        metadata["exit"] = result.exitCode;
    }

    if (result.signal !== null) {
        metadata["signal"] = result.signal;
    }

    if (result.timedOut) {
        metadata["timeout"] = true;
    }

    if (result.cancelled) {
        metadata["cancelled"] = true;
    }

    return {
        description: input.command,
        metadata,
        sessionID: input.sessionID,
        text: `<background-result kind="shell" id="${escapeNotificationText(input.shellID)}" state="${state}" command="${escapeNotificationText(input.command)}">\n${escapeNotificationText(text)}\n</background-result>`
    };
};

const buildErrorNotification = (input: BackgroundWatchInput, error: unknown): BackgroundNotification => {
    const message = error instanceof Error ? error.message : String(error);

    return {
        description: input.command,
        metadata: {
            shellID: input.shellID,
            source: "shell_unsandboxed",
            state: "error"
        },
        sessionID: input.sessionID,
        text: `<background-result kind="shell" id="${escapeNotificationText(input.shellID)}" state="error" command="${escapeNotificationText(input.command)}">\nUnable to execute command: ${escapeNotificationText(message)}\n</background-result>`
    };
};

const sendNotification = (sendSynthetic: SendSynthetic, notification: BackgroundNotification): void => {
    void sendSynthetic(notification).catch(() => null);
};

const createBackgroundCommandManager = (sendSynthetic: SendSynthetic): BackgroundCommandManager => {
    const activeStops = new Set<() => void>();
    let disposed = false;

    const watch: WatchBackground = (handle, timer, input) => {
        const stop = (): void => {
            if (timer !== null) {
                clearTimeout(timer);
            }

            handle.kill();
        };

        const cleanup = (): void => {
            if (timer !== null) {
                clearTimeout(timer);
            }

            activeStops.delete(stop);
        };

        activeStops.add(stop);

        const onFulfilled = (result: CommandResult): void => {
            cleanup();

            if (disposed) {
                removeCommandOutput(handle.outputPath);

                return;
            }

            sendNotification(sendSynthetic, buildSuccessNotification(input, result));
        };

        const onRejected = (error: unknown): void => {
            cleanup();
            removeCommandOutput(handle.outputPath);

            if (disposed) return;

            sendNotification(sendSynthetic, buildErrorNotification(input, error));
        };

        void handle.result.then(onFulfilled, onRejected);

        if (disposed) {
            stop();
        }
    };

    const dispose = (): void => {
        disposed = true;

        const stops = Array.from(activeStops);

        activeStops.clear();

        for (const stop of stops) {
            stop();
        }
    };

    return {
        dispose,
        watch
    };
};

export {
    backgroundToolResult,
    createBackgroundCommandManager,
    foregroundToolResult,
    type BackgroundWatchInput,
    type ToolResponse,
    type WatchBackground
};
