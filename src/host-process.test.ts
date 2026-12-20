import { describe, expect, test } from "vitest";
import os from "node:os";
import path from "node:path";
import { runHostProcess } from "./host-process";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const CMD = process.env["ComSpec"] ?? "cmd.exe";
const PARTIAL_OUTPUT_COMMAND = "set /p ={<nul & ping -n 3 127.0.0.1 >nul";
const TIMEOUT_MS = 150;
const ABORT_DELAY_MS = 300;
const ABORT_TIMEOUT_MS = 5_000;
const NO_TIMEOUT_MS = 0;
const MAX_STDERR_LENGTH = 8_192;
const LARGE_STDERR_LENGTH = 16_384;
const STREAM_TEST_TIMEOUT_MS = 10_000;

const parseLine = (line: string): boolean => {
    JSON.parse(line);

    return false;
};

describe("host process", () => {
    windowsOnly("times out without processing a partial stdout line", async () => {
        const result = await runHostProcess({
            args: ["/d", "/s", "/c", PARTIAL_OUTPUT_COMMAND],
            command: CMD,
            cwd: process.cwd(),
            env: process.env,
            onStdoutLine: parseLine,
            signal: new AbortController().signal,
            timeoutMs: TIMEOUT_MS
        });

        expect(result.timedOut).toBe(true);
        expect(result.cancelled).toBe(false);
    });

    windowsOnly("cancels without processing a partial stdout line", async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            controller.abort();
        }, ABORT_DELAY_MS);

        try {
            const result = await runHostProcess({
                args: ["/d", "/s", "/c", PARTIAL_OUTPUT_COMMAND],
                command: CMD,
                cwd: process.cwd(),
                env: process.env,
                onStdoutLine: parseLine,
                signal: controller.signal,
                timeoutMs: ABORT_TIMEOUT_MS
            });

            expect(result.cancelled).toBe(true);
            expect(result.timedOut).toBe(false);
        } finally {
            clearTimeout(timer);
        }
    });

    windowsOnly("rejects when the process cannot start", async () => {
        const missingCommand = path.join(os.tmpdir(), "opencode-auto-approve-missing.exe");

        await expect(
            runHostProcess({
                args: [],
                command: missingCommand,
                cwd: process.cwd(),
                env: process.env,
                signal: new AbortController().signal,
                timeoutMs: NO_TIMEOUT_MS
            })
        ).rejects.toThrow();
    });

    test("bounds stderr to 8 KiB", async () => {
        const result = await runHostProcess({
            args: ["-e", `process.stderr.write("x".repeat(${String(LARGE_STDERR_LENGTH)}))`],
            command: process.execPath,
            cwd: process.cwd(),
            env: process.env,
            signal: new AbortController().signal,
            timeoutMs: STREAM_TEST_TIMEOUT_MS
        });

        expect(result.stderr).toBe("x".repeat(MAX_STDERR_LENGTH));
    });
});
