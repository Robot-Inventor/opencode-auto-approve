import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { type CommandOutputWriter, openCommandOutput, removeCommandOutput } from "./host-command-output";
import path from "node:path";
import { readCommandOutput } from "./host-command-preview";

const SUCCESS_EXIT_CODE = 0;
const SYSTEM_ROOT = process.env["SystemRoot"] ?? "C:\\Windows";
const TASKKILL_EXECUTABLE = path.join(SYSTEM_ROOT, "System32", "taskkill.exe");

interface CommandResult {
    cancelled: boolean;
    exitCode: number | null;
    output: string;
    signal: string | null;
    timedOut: boolean;
    truncated: boolean;
}

interface HostCommandOptions {
    args: string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    shell: string;
    windowsVerbatimArguments: boolean;
}

interface StartHostCommandOptions extends HostCommandOptions {
    outputPath: string;
    signal?: AbortSignal | null;
}

interface HostCommandHandle {
    readonly outputPath: string;
    readonly pid: number | null;
    readonly result: Promise<CommandResult>;
    detachSignal(): void;
    kill(): void;
    timeout(): void;
}

interface CommandState {
    abortListener: (() => void) | null;
    cancelled: boolean;
    settled: boolean;
    signal: AbortSignal | null;
    timedOut: boolean;
}

const CANCELLED_RESULT = {
    cancelled: true,
    exitCode: null,
    output: "",
    signal: null,
    timedOut: false,
    truncated: false
} as const satisfies CommandResult;

const sendKillSignal = (pid: number): boolean => {
    try {
        process.kill(pid, "SIGKILL");

        return true;
    } catch {
        return false;
    }
};

const killProcessTree = (pid?: number): void => {
    if (typeof pid === "undefined") return;

    if (process.platform !== "win32") {
        if (!sendKillSignal(-pid)) {
            sendKillSignal(pid);
        }

        return;
    }

    spawnSync(TASKKILL_EXECUTABLE, ["/pid", String(pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true
    });
};

const spawnCommand = (options: StartHostCommandOptions, writer: CommandOutputWriter): ChildProcess => {
    try {
        return spawn(options.shell, options.args, {
            cwd: options.cwd,
            detached: process.platform !== "win32",
            env: options.env,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
            windowsVerbatimArguments: options.windowsVerbatimArguments
        });
    } catch (error) {
        writer.close();
        removeCommandOutput(options.outputPath);

        throw error;
    }
};

const detachSignal = (state: CommandState): void => {
    if (state.abortListener === null || state.signal === null) return;

    state.signal.removeEventListener("abort", state.abortListener);
    state.abortListener = null;
};

const noop = (): void => {
    killProcessTree();
};

const cancelledHandle = (outputPath: string): HostCommandHandle => ({
    detachSignal: noop,
    kill: noop,
    outputPath,
    pid: null,
    result: Promise.resolve(CANCELLED_RESULT),
    timeout: noop
});

const createCommandResult = (input: {
    child: ChildProcess;
    outputPath: string;
    state: CommandState;
    writer: CommandOutputWriter;
}): Promise<CommandResult> =>
    new Promise<CommandResult>((resolve, reject) => {
        const { child, outputPath, state, writer } = input;

        const fail = (error: unknown, killChild: boolean): void => {
            if (state.settled) return;

            state.settled = true;
            detachSignal(state);

            try {
                writer.close();
            } catch {
                // The file handle may already be unusable after a write error.
            }

            if (killChild) {
                killProcessTree(child.pid);
            }

            reject(error instanceof Error ? error : new Error(String(error)));
        };

        const onData = (chunk: Buffer): void => {
            if (state.settled) return;

            try {
                writer.write(chunk);
            } catch (error) {
                fail(error, true);
            }
        };

        child.stdout?.on("data", onData);
        child.stderr?.on("data", onData);
        child.on("error", (error) => {
            fail(error, false);
        });

        child.on("close", (exitCode, exitSignal) => {
            if (state.settled) return;

            state.settled = true;
            detachSignal(state);

            try {
                writer.close();

                const { output, truncated } = readCommandOutput(outputPath);

                resolve({
                    cancelled: state.cancelled,
                    exitCode,
                    output,
                    signal: exitSignal,
                    timedOut: state.timedOut,
                    truncated
                });
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    });

const createControls = (
    child: ChildProcess,
    state: CommandState
): Pick<HostCommandHandle, "detachSignal" | "kill" | "timeout"> => {
    const kill = (): void => {
        if (state.settled) return;

        killProcessTree(child.pid);
    };

    const timeout = (): void => {
        if (state.settled) return;

        state.timedOut = true;
        killProcessTree(child.pid);
    };

    return {
        detachSignal: (): void => {
            detachSignal(state);
        },
        kill,
        timeout
    };
};

const startHostCommand = (options: StartHostCommandOptions): HostCommandHandle => {
    if (options.signal?.aborted) return cancelledHandle(options.outputPath);

    const writer = openCommandOutput(options.outputPath);
    const child = spawnCommand(options, writer);
    const state: CommandState = {
        abortListener: null,
        cancelled: false,
        settled: false,
        signal: options.signal ?? null,
        timedOut: false
    };

    const result = createCommandResult({
        child,
        outputPath: options.outputPath,
        state,
        writer
    });

    const controls = createControls(child, state);

    if (typeof options.signal !== "undefined" && options.signal !== null) {
        const abortListener = (): void => {
            if (state.settled) return;

            state.cancelled = true;
            controls.kill();
        };

        state.abortListener = abortListener;
        options.signal.addEventListener("abort", abortListener, { once: true });
    }

    return {
        ...controls,
        outputPath: options.outputPath,
        pid: child.pid ?? null,
        result
    };
};

const formatCommandResult = (result: CommandResult, timeoutMs: number): string => {
    const parts: string[] = [];

    if (result.output !== "") {
        parts.push(result.output.replace(/\r?\n$/u, ""));
    }

    if (result.timedOut) {
        parts.push(`Command timed out after ${String(timeoutMs)} ms.`);
    } else if (result.cancelled) {
        parts.push("Command cancelled.");
    } else if (result.signal !== null) {
        parts.push(`Command terminated by signal ${result.signal}.`);
    } else if (result.exitCode !== null && result.exitCode !== SUCCESS_EXIT_CODE) {
        parts.push(`Exit code: ${String(result.exitCode)}`);
    }

    return parts.length ? parts.join("\n\n") : "(no output)";
};

export {
    CANCELLED_RESULT,
    formatCommandResult,
    killProcessTree,
    startHostCommand,
    type CommandResult,
    type HostCommandHandle
};
