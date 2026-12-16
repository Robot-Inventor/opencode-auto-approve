import { spawn, spawnSync } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import path from "node:path";

const MAX_OUTPUT_LENGTH = 1_000_000;
const STRING_START = 0;
const NO_TIMEOUT_MS = 0;
const SUCCESS_EXIT_CODE = 0;
const NO_PARTS = 0;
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

interface RunCommandOptions {
    args: string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    shell: string;
    signal: AbortSignal;
    timeoutMs: number;
    windowsVerbatimArguments: boolean;
}

const CANCELLED_RESULT = {
    cancelled: true,
    exitCode: null,
    output: "",
    signal: null,
    timedOut: false,
    truncated: false
} as const satisfies CommandResult;

const killProcessTree = (pid: number | undefined): void => {
    if (typeof pid === "undefined") return;

    if (process.platform !== "win32") {
        try {
            process.kill(pid, "SIGKILL");
        } catch {
            return;
        }

        return;
    }

    spawnSync(TASKKILL_EXECUTABLE, ["/pid", String(pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true
    });
};

const runHostCommand = (options: RunCommandOptions): Promise<CommandResult> => {
    if (options.signal.aborted) {
        return Promise.resolve(CANCELLED_RESULT);
    }

    return new Promise((resolve, reject) => {
        const child = spawn(options.shell, options.args, {
            cwd: options.cwd,
            env: options.env,
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
            windowsVerbatimArguments: options.windowsVerbatimArguments
        });

        const stdoutDecoder = new StringDecoder("utf8");
        const stderrDecoder = new StringDecoder("utf8");
        let output = "";
        let truncated = false;
        let timedOut = false;
        let cancelled = false;
        let settled = false;

        const append = (text: string): void => {
            if (truncated) return;

            const remaining = MAX_OUTPUT_LENGTH - output.length;

            if (text.length <= remaining) {
                output += text;
            } else {
                output += text.slice(STRING_START, remaining);
                truncated = true;
            }
        };

        const kill = (): void => {
            killProcessTree(child.pid);
        };

        const timer =
            options.timeoutMs > NO_TIMEOUT_MS
                ? setTimeout(() => {
                      timedOut = true;
                      kill();
                  }, options.timeoutMs)
                : null;

        const onAbort = (): void => {
            cancelled = true;
            kill();
        };

        const cleanup = (): void => {
            if (timer !== null) {
                clearTimeout(timer);
            }

            options.signal.removeEventListener("abort", onAbort);
            settled = true;
        };

        options.signal.addEventListener("abort", onAbort, { once: true });

        child.stdout.on("data", (chunk: Buffer) => {
            append(stdoutDecoder.write(chunk));
        });

        child.stderr.on("data", (chunk: Buffer) => {
            append(stderrDecoder.write(chunk));
        });

        child.on("error", (error) => {
            if (settled) return;

            cleanup();
            reject(error);
        });

        child.on("close", (exitCode, exitSignal) => {
            if (settled) return;

            append(stdoutDecoder.end());
            append(stderrDecoder.end());
            cleanup();
            resolve({
                cancelled,
                exitCode,
                output,
                signal: exitSignal,
                timedOut,
                truncated
            });
        });
    });
};

const formatCommandResult = (result: CommandResult, timeoutMs: number): string => {
    const parts: string[] = [];

    if (result.output !== "") {
        parts.push(result.output.replace(/\r?\n$/u, ""));
    }

    if (result.truncated) {
        parts.push("[output truncated]");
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

    return parts.length === NO_PARTS ? "(no output)" : parts.join("\n\n");
};

export { formatCommandResult, killProcessTree, runHostCommand, type CommandResult };
