import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { killProcessTree } from "./host-command";

const MAX_STDERR_LENGTH = 8_192;
const STRING_START = 0;
const NEXT_CHARACTER = 1;
const NOT_FOUND = -1;
const NO_TIMEOUT_MS = 0;
const TRAILING_CHARACTER_LENGTH = 1;

interface HostProcessOptions {
    args: string[];
    command: string;
    cwd: string;
    env: NodeJS.ProcessEnv;
    onStdoutLine?: (line: string) => boolean;
    signal: AbortSignal;
    timeoutMs: number;
}

interface HostProcessResult {
    cancelled: boolean;
    exitCode: number | null;
    exitSignal: string | null;
    stderr: string;
    stoppedEarly: boolean;
    timedOut: boolean;
}

interface ProcessState {
    abortListener: (() => void) | null;
    callbackError: Error | null;
    cancelled: boolean;
    child: ChildProcessByStdio<null, Readable, Readable>;
    options: HostProcessOptions;
    reject: (reason: Error) => void;
    resolve: (result: HostProcessResult) => void;
    settled: boolean;
    stderr: string;
    stdoutBuffer: string;
    stoppedEarly: boolean;
    timedOut: boolean;
    timer: NodeJS.Timeout | null;
}

const CANCELLED_PROCESS_RESULT = {
    cancelled: true,
    exitCode: null,
    exitSignal: null,
    stderr: "",
    stoppedEarly: false,
    timedOut: false
} as const satisfies HostProcessResult;

const toError = (value: unknown): Error => {
    if (value instanceof Error) return value;

    return new Error(typeof value === "string" ? value : "Host process callback failed.");
};

const appendStderr = (state: ProcessState, text: string): void => {
    if (state.stderr.length >= MAX_STDERR_LENGTH) return;

    const remaining = MAX_STDERR_LENGTH - state.stderr.length;

    state.stderr += text.length <= remaining ? text : text.slice(STRING_START, remaining);
};

const cleanupState = (state: ProcessState): void => {
    if (state.timer !== null) {
        clearTimeout(state.timer);
    }

    if (state.abortListener !== null) {
        state.options.signal.removeEventListener("abort", state.abortListener);
    }

    state.settled = true;
};

const handleLine = (state: ProcessState, rawLine: string): boolean => {
    const { onStdoutLine } = state.options;
    const isInactive = state.timedOut || state.cancelled;
    const shouldSkip = state.stoppedEarly || isInactive || typeof onStdoutLine === "undefined";

    if (shouldSkip) return true;

    const line = rawLine.endsWith("\r")
        ? rawLine.slice(STRING_START, rawLine.length - TRAILING_CHARACTER_LENGTH)
        : rawLine;

    try {
        if (!onStdoutLine(line)) return false;
    } catch (error) {
        state.callbackError = toError(error);
    }

    state.stoppedEarly = true;
    killProcessTree(state.child.pid);

    return true;
};

const handleStdout = (state: ProcessState, text: string): void => {
    const isInactive = state.timedOut || state.cancelled;
    const shouldSkip = state.stoppedEarly || isInactive || typeof state.options.onStdoutLine === "undefined";

    if (shouldSkip) return;

    state.stdoutBuffer += text;

    let newlineIndex = state.stdoutBuffer.indexOf("\n");

    while (newlineIndex !== NOT_FOUND) {
        const line = state.stdoutBuffer.slice(STRING_START, newlineIndex);

        state.stdoutBuffer = state.stdoutBuffer.slice(newlineIndex + NEXT_CHARACTER);

        if (handleLine(state, line)) break;

        newlineIndex = state.stdoutBuffer.indexOf("\n");
    }
};

const runHostProcess = (options: HostProcessOptions): Promise<HostProcessResult> => {
    if (options.signal.aborted) return Promise.resolve(CANCELLED_PROCESS_RESULT);

    return new Promise((resolve, reject) => {
        const state: ProcessState = {
            abortListener: null,
            callbackError: null,
            cancelled: false,
            child: spawn(options.command, options.args, {
                cwd: options.cwd,
                detached: process.platform !== "win32",
                env: options.env,
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true
            }),
            options,
            reject,
            resolve,
            settled: false,
            stderr: "",
            stdoutBuffer: "",
            stoppedEarly: false,
            timedOut: false,
            timer: null
        };

        const flushStdout = (): void => {
            const canFlush = !state.timedOut && !state.cancelled && typeof state.options.onStdoutLine !== "undefined";

            if (canFlush) {
                if (!state.stoppedEarly && state.stdoutBuffer !== "") {
                    handleLine(state, state.stdoutBuffer);
                }
            }
        };

        if (options.timeoutMs > NO_TIMEOUT_MS) {
            state.timer = setTimeout(() => {
                state.timedOut = true;
                killProcessTree(state.child.pid);
            }, options.timeoutMs);
        }

        const abortListener = (): void => {
            state.cancelled = true;
            killProcessTree(state.child.pid);
        };

        state.abortListener = abortListener;
        options.signal.addEventListener("abort", abortListener, { once: true });
        state.child.stdout.setEncoding("utf8");
        state.child.stderr.setEncoding("utf8");
        state.child.stdout.on("data", (text: string) => {
            handleStdout(state, text);
        });

        state.child.stderr.on("data", (text: string) => {
            appendStderr(state, text);
        });

        state.child.on("error", (error) => {
            if (state.settled) return;

            cleanupState(state);
            reject(error);
        });

        state.child.on("close", (exitCode, exitSignal) => {
            if (state.settled) return;

            flushStdout();
            cleanupState(state);

            const wasStoppedByFailure = state.timedOut || state.cancelled;

            if (state.callbackError !== null && !wasStoppedByFailure) {
                reject(state.callbackError);

                return;
            }

            resolve({
                cancelled: state.cancelled,
                exitCode,
                exitSignal,
                stderr: state.stderr,
                stoppedEarly: state.stoppedEarly,
                timedOut: state.timedOut
            });
        });
    });
};

export { runHostProcess, type HostProcessResult };
