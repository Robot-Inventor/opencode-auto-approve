import { DEFAULT_HOST_SHELL, createHarness } from "./unsandboxed-test-helpers";
import { afterAll, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const isWindows = process.platform === "win32";
const cancelCommand = isWindows ? "ping -n 5 127.0.0.1 >nul & echo aborted" : "sleep 5; echo done";
const CANCEL_EXIT_TIMEOUT_MS = 3_000;
const TEST_TIMEOUT_MS = 15_000;
const SHORT_TIMEOUT_MS = 100;
const BYTES_PER_KIBIBYTE = 1024;
const PREVIEW_LIMIT_KIBIBYTES = 50;
const PREVIEW_LIMIT_BYTES = PREVIEW_LIMIT_KIBIBYTES * BYTES_PER_KIBIBYTE;
const TEST_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));

process.env["XDG_DATA_HOME"] = TEST_DATA_ROOT;

afterAll(() => {
    fs.rmSync(TEST_DATA_ROOT, { force: true, recursive: true });
});

describe("shell_unsandboxed", () => {
    supportedPlatform("registers shell_unsandboxed as a direct tool", async () => {
        const { setup } = createHarness();
        const { registration, tool } = await setup();

        expect(tool.options?.codemode).toBe(false);

        await registration.dispose();
    });

    supportedPlatform("requests permission and executes the command", async () => {
        const { permissions, setup, toolContext } = createHarness();
        const { registration, tool } = await setup();

        const result = await tool.execute({ command: "echo unsandboxed-ok" }, toolContext);
        const quoted = await tool.execute({ command: 'echo "hello world"' }, toolContext);
        const [permissionInput] = permissions;

        if (typeof permissionInput === "undefined") throw new Error("permission was not requested");

        expect(permissionInput.action).toBe("shell_unsandboxed");
        expect(permissionInput.resources).toEqual(["echo unsandboxed-ok"]);
        expect(permissionInput.metadata).toEqual({
            command: "echo unsandboxed-ok",
            shell: DEFAULT_HOST_SHELL,
            workdir: process.cwd(),
            workspace: process.cwd()
        });

        expect("save" in permissionInput).toBe(false);
        expect(result.content).toContain("unsandboxed-ok");
        expect(quoted.content).toContain(isWindows ? '"hello world"' : "hello world");
        expect(quoted.content).not.toContain('\\"');

        await registration.dispose();
    });

    supportedPlatform(
        "cancels a running foreground command when aborted",
        async () => {
            const controller = new AbortController();
            const { setup, toolContext } = createHarness({ signal: controller.signal });
            const { registration, tool } = await setup();
            const execution = tool.execute({ command: cancelCommand }, toolContext);
            const startedAt = Date.now();

            setTimeout(() => {
                controller.abort();
            }, SHORT_TIMEOUT_MS);

            const result = await execution;

            expect(result.content).toContain("Command cancelled.");
            expect(result.metadata?.["cancelled"]).toBe(true);

            if (!isWindows) {
                expect(Date.now() - startedAt).toBeLessThan(CANCEL_EXIT_TIMEOUT_MS);
            }

            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );

    supportedPlatform(
        "keeps the output file referenced by a truncated foreground result",
        async () => {
            const { setup, toolContext } = createHarness();
            const { registration, tool } = await setup();
            const command = `"${process.execPath}" -e "process.stdout.write('a'.repeat(60000))"`;
            const result = await tool.execute({ command }, toolContext);
            const match = /full output saved to (?<path>.+)\]/u.exec(result.content ?? "");
            const outputPath = match?.groups?.["path"];

            if (typeof outputPath !== "string") throw new Error("truncated output path was not reported");

            expect(fs.existsSync(outputPath)).toBe(true);
            expect(fs.statSync(outputPath).size).toBeGreaterThan(PREVIEW_LIMIT_BYTES);

            fs.rmSync(outputPath, { force: true });
            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );
});
