import { type CommandResult, formatCommandResult, startHostCommand } from "./host-command.js";
import { afterAll, describe, expect, test } from "vitest";
import { createShellOutput } from "./host-command-output.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_TIMEOUT_MS = 10_000;
const SHORT_TIMEOUT_MS = 100;
const SUCCESS_EXIT_CODE = 0;
const NO_TIMEOUT_MS = 0;
const BYTES_PER_KIBIBYTE = 1024;
const MAX_PREVIEW_KIBIBYTES = 50;
const MAX_PREVIEW_BYTES = MAX_PREVIEW_KIBIBYTES * BYTES_PER_KIBIBYTE;
const MAX_PREVIEW_LINES = 2_000;
const UTF8_BYTES_PER_MULTIBYTE_CHAR = 3;
const ONE_CHAR = 1;
const TEST_PROJECT_ID = "prj_test";
const TEST_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));

process.env["XDG_DATA_HOME"] = TEST_DATA_ROOT;

afterAll(() => {
    fs.rmSync(TEST_DATA_ROOT, { force: true, recursive: true });
});

interface TestCommandOptions {
    args: string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    shell: string;
    signal: AbortSignal;
    timeoutMs: number;
    windowsVerbatimArguments: boolean;
}

const createOutputPath = (): string => createShellOutput(TEST_PROJECT_ID).outputPath;

const runCommand = async (options: TestCommandOptions): Promise<CommandResult> => {
    const outputPath = createOutputPath();
    const handle = startHostCommand({ ...options, outputPath });
    let timer: NodeJS.Timeout | null = null;

    if (options.timeoutMs > NO_TIMEOUT_MS) {
        timer = setTimeout(() => {
            handle.timeout();
        }, options.timeoutMs);
    }

    try {
        return await handle.result;
    } finally {
        if (timer !== null) {
            clearTimeout(timer);
        }

        fs.rmSync(outputPath, { force: true });
    }
};

describe("host command execution", () => {
    test("captures output and formats successful results", async () => {
        const result = await runCommand({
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

        const result = await runCommand({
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

        const result = await runCommand({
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
        const result = await runCommand({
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

describe("host command output lifecycle", () => {
    test("rejects when the output file disappears while the command is running", async () => {
        const outputPath = createOutputPath();
        const handle = startHostCommand({
            args: ["-e", "setTimeout(() => {}, 200)"],
            cwd: process.cwd(),
            env: process.env,
            outputPath,
            shell: process.execPath,
            windowsVerbatimArguments: false
        });

        fs.rmSync(outputPath, { force: true });

        await expect(handle.result).rejects.toThrow();
    });

    test("stores full output beyond the preview limit", async () => {
        const outputPath = createOutputPath();
        const bytes = MAX_PREVIEW_BYTES + ONE_CHAR;
        const handle = startHostCommand({
            args: ["-e", `process.stdout.write("a".repeat(${String(bytes)}))`],
            cwd: process.cwd(),
            env: process.env,
            outputPath,
            shell: process.execPath,
            windowsVerbatimArguments: false
        });

        try {
            const result = await handle.result;

            expect(result.output).toContain("full output saved to");
            expect(result.output.startsWith("a")).toBe(true);
            expect(result.output.endsWith("a")).toBe(true);
            expect(result.truncated).toBe(true);
            expect(fs.statSync(outputPath).size).toBe(bytes);
        } finally {
            fs.rmSync(outputPath, { force: true });
        }
    });
});

describe("host command output truncation", () => {
    test("replaces incomplete trailing UTF-8 bytes", async () => {
        const result = await runCommand({
            args: ["-e", "process.stdout.write(Buffer.from([0xe6, 0x97]))"],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.output).toContain("\uFFFD");
        expect(result.truncated).toBe(false);
    });

    test("keeps the beginning and end when output exceeds the byte limit", async () => {
        const script = `process.stdout.write("HEAD" + "x".repeat(${String(MAX_PREVIEW_BYTES)}) + "TAIL")`;
        const result = await runCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.truncated).toBe(true);
        expect(result.output.startsWith("HEAD")).toBe(true);
        expect(result.output.endsWith("TAIL")).toBe(true);
        expect(result.output).toContain("cut; full output saved to");
    });

    test("keeps multibyte output within the byte limit", async () => {
        const repeats = Math.floor(MAX_PREVIEW_BYTES / UTF8_BYTES_PER_MULTIBYTE_CHAR);
        const script = `process.stdout.write("あ".repeat(${String(repeats)}))`;
        const result = await runCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.output.length).toBe(repeats);
        expect(result.truncated).toBe(false);
        expect(result.output.startsWith("あ")).toBe(true);
    });

    test("truncates multibyte output at a character boundary", async () => {
        const repeats = Math.floor(MAX_PREVIEW_BYTES / UTF8_BYTES_PER_MULTIBYTE_CHAR) + ONE_CHAR;
        const script = `process.stdout.write("あ".repeat(${String(repeats)}))`;
        const result = await runCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.truncated).toBe(true);
        expect(result.output.startsWith("あ")).toBe(true);
        expect(result.output.endsWith("あ")).toBe(true);
        expect(result.output).not.toContain("\uFFFD");
        expect(result.output).toContain("full output saved to");
    });
});

describe("host command output line limits", () => {
    test("truncates output beyond the line limit", async () => {
        const script = `process.stdout.write("line\\n".repeat(${String(MAX_PREVIEW_LINES + ONE_CHAR)}))`;
        const result = await runCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.truncated).toBe(true);
        expect(result.output.startsWith("line")).toBe(true);
        expect(result.output.endsWith("line")).toBe(true);
        expect(result.output.split("\n").filter((line) => line === "line").length).toBe(MAX_PREVIEW_LINES);
    });

    test("keeps trailing newlines within the line limit", async () => {
        const script = `process.stdout.write("line\\n".repeat(${String(MAX_PREVIEW_LINES)}))`;
        const result = await runCommand({
            args: ["-e", script],
            cwd: process.cwd(),
            env: process.env,
            shell: process.execPath,
            signal: new AbortController().signal,
            timeoutMs: TEST_TIMEOUT_MS,
            windowsVerbatimArguments: false
        });

        expect(result.truncated).toBe(false);
    });
});
