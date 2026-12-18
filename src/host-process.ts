import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { killProcessTree } from "./host-command";

const MAX_STDERR_LENGTH = 16_384;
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

interface HostProcessState {
    abortListener: (() => void) | null;
    callbackError: Error | null;
    cancelled: boolean;
    child: ChildProcessByStdio<null, Readable, Readable>;
    options: HostProcessOptions;
    reject: (reason: Error) => void;
    resolve: (result: HostProcessResult) => void;
    settled: boolean;
    stderr: string;
    stderrDecoder: StringDecoder;
    stdoutBuffer: string;
    stdoutDecoder: StringDecoder;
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

const appendStderr = (state: HostProcessState, text: string): void => {
    if (state.stderr.length >= MAX_STDERR_LENGTH) return;

    const remaining = MAX_STDERR_LENGTH - state.stderr.length;

    state.stderr += text.length <= remaining ? text : text.slice(STRING_START, remaining);
};

const killState = (state: HostProcessState): void => {
    killProcessTree(state.child.pid);
};

const toError = (value: unknown): Error => {
    if (value instanceof Error) return value;

    return new Error(typeof value === "string" ? value : "Host process callback failed.");
};

const handleLine = (state: HostProcessState, rawLine: string): boolean => {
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
    killState(state);

    return true;
};

const handleStdout = (state: HostProcessState, text: string): void => {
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

const flushStdout = (state: HostProcessState): void => {
    const isInactive = state.timedOut || state.cancelled;

    if (isInactive || typeof state.options.onStdoutLine === "undefined") return;

    handleStdout(state, state.stdoutDecoder.end());

    if (!state.stoppedEarly && state.stdoutBuffer !== "") {
        handleLine(state, state.stdoutBuffer);
    }
};

const cleanupState = (state: HostProcessState): void => {
    if (state.timer !== null) {
        clearTimeout(state.timer);
    }

    if (state.abortListener !== null) {
        state.options.signal.removeEventListener("abort", state.abortListener);
    }

    state.settled = true;
};

const finishProcess = (state: HostProcessState, exitCode: number | null, exitSignal: string | null): void => {
    if (state.settled) return;

    appendStderr(state, state.stderrDecoder.end());
    flushStdout(state);
    cleanupState(state);

    const wasStoppedByFailure = state.timedOut || state.cancelled;

    if (state.callbackError !== null && !wasStoppedByFailure) {
        state.reject(state.callbackError);

        return;
    }

    state.resolve({
        cancelled: state.cancelled,
        exitCode,
        exitSignal,
        stderr: state.stderr,
        stoppedEarly: state.stoppedEarly,
        timedOut: state.timedOut
    });
};

const createTimer = (state: HostProcessState): void => {
    if (state.options.timeoutMs <= NO_TIMEOUT_MS) return;

    state.timer = setTimeout(() => {
        state.timedOut = true;
        killState(state);
    }, state.options.timeoutMs);
};

const registerAbort = (state: HostProcessState): void => {
    const listener = (): void => {
        state.cancelled = true;
        killState(state);
    };

    state.abortListener = listener;
    state.options.signal.addEventListener("abort", listener, { once: true });
};

const attachListeners = (state: HostProcessState): void => {
    const { child } = state;

    child.stdout.on("data", (chunk: Buffer) => {
        handleStdout(state, state.stdoutDecoder.write(chunk));
    });

    child.stderr.on("data", (chunk: Buffer) => {
        appendStderr(state, state.stderrDecoder.write(chunk));
    });

    child.on("error", (error) => {
        if (state.settled) return;

        cleanupState(state);
        state.reject(error);
    });

    child.on("close", (exitCode, exitSignal) => {
        finishProcess(state, exitCode, exitSignal);
    });
};

const createState = (
    options: HostProcessOptions,
    resolve: HostProcessState["resolve"],
    reject: HostProcessState["reject"]
): HostProcessState => {
    const state: HostProcessState = {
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
        stderrDecoder: new StringDecoder("utf8"),
        stdoutBuffer: "",
        stdoutDecoder: new StringDecoder("utf8"),
        stoppedEarly: false,
        timedOut: false,
        timer: null
    };

    return state;
};

const runHostProcess = (options: HostProcessOptions): Promise<HostProcessResult> => {
    if (options.signal.aborted) {
        return Promise.resolve(CANCELLED_PROCESS_RESULT);
    }

    return new Promise((resolve, reject) => {
        const state = createState(options, resolve, reject);

        createTimer(state);
        registerAbort(state);
        attachListeners(state);
    });
};

export { runHostProcess, type HostProcessResult };
