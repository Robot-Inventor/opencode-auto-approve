import { describe, expect, test } from "bun:test";
import { formatCommandResult, runHostCommand } from "./host-command.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_TIMEOUT_MS = 10_000;
const SHORT_TIMEOUT_MS = 100;
const SUCCESS_EXIT_CODE = 0;

describe("host command execution", () => {
    test("captures output and formats successful results", async () => {
        const result = await runHostCommand({
            args: ["-e", "process.stdout.write('hello')"],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.exitCode).toBe(SUCCESS_EXIT_CODE);
        expect(result.output).toBe("hello");
        expect(formatCommandResult(result, TEST_TIMEOUT_MS)).toBe("hello");
    });

    test("decodes UTF-8 characters split across chunks", async () => {
        const script =
            "process.stdout.write(Buffer.from([0xe6,0x97]));setTimeout(() => process.stdout.write(Buffer.from([0xa5])), 20)";

        const result = await runHostCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.output).toBe("日");
    });

    test("does not start a command when the signal is already aborted", async () => {
        const target = path.join(os.tmpdir(), `opencode-auto-approve-abort-${String(process.pid)}.txt`);
        const controller = new AbortController();

        fs.rmSync(target, { force: true });
        controller.abort();

        const script = `require("node:fs").writeFileSync(${JSON.stringify(target)}, "written")`;

        const result = await runHostCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: controller.signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.cancelled).toBe(true);
        expect(fs.existsSync(target)).toBe(false);
        expect(formatCommandResult(result, TEST_TIMEOUT_MS)).toBe("Command cancelled.");
    });

    test("terminates a command when it times out", async () => {
        const result = await runHostCommand({
            args: ["-e", "setInterval(() => {}, 1000)"],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: SHORT_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.timedOut).toBe(true);
        expect(formatCommandResult(result, SHORT_TIMEOUT_MS)).toContain("Command timed out");
    });
});
