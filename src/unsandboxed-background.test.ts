import { afterAll, describe, expect, test } from "vitest";
import {
    createHarness,
    expectBackgroundStart,
    expectCompletedNotification,
    expectEscapedCommandNotification
} from "./unsandboxed-test-helpers";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const TEST_TIMEOUT_MS = 15_000;
const SHORT_TIMEOUT_MS = 100;
const DISPOSE_WAIT_MS = 1500;
const SIGNAL_CHECK = 0;
const REASON = "Run the background test command.";
const TEST_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));

process.env["XDG_DATA_HOME"] = TEST_DATA_ROOT;

afterAll(() => {
    fs.rmSync(TEST_DATA_ROOT, { force: true, recursive: true });
});

const isProcessAlive = (pid: number): boolean => {
    try {
        process.kill(pid, SIGNAL_CHECK);

        return true;
    } catch {
        return false;
    }
};

describe("shell_unsandboxed background commands", () => {
    windowsOnly(
        "runs a background command and notifies the session when it finishes",
        async () => {
            const { setup, toolContext, waitForNotification } = createHarness();
            const { registration, tool } = await setup();
            const marker = path.join(os.tmpdir(), `opencode-auto-approve-background-${randomUUID()}.txt`);
            const command = `ping -n 2 127.0.0.1 >nul & echo background-ok & echo done>"${marker}"`;

            const result = await tool.execute({ background: true, command, reason: REASON }, toolContext);
            const { outputPath, shellID } = expectBackgroundStart(result);

            expect(fs.existsSync(marker)).toBe(false);

            const notification = await waitForNotification();

            expect(fs.existsSync(marker)).toBe(true);
            expect(notification.sessionID).toBe("ses_test");
            expect(notification.description).toBe(command);
            expectCompletedNotification(notification);
            expectEscapedCommandNotification(notification, command);
            expect(notification.text).toContain("background-ok");
            expect(notification.metadata?.["shellID"]).toBe(shellID);
            expect(fs.readFileSync(outputPath, "utf8")).toContain("background-ok");

            fs.rmSync(marker, { force: true });
            await registration.dispose();
            expect(fs.existsSync(outputPath)).toBe(true);
            fs.rmSync(outputPath, { force: true });
        },
        TEST_TIMEOUT_MS
    );

    windowsOnly(
        "moves a timed out foreground command to the background",
        async () => {
            const { setup, toolContext, waitForNotification } = createHarness();
            const { registration, tool } = await setup();
            const command = "ping -n 2 127.0.0.1 >nul & echo timeout-background-ok";

            const result = await tool.execute({ command, reason: REASON, timeout: SHORT_TIMEOUT_MS }, toolContext);
            const { outputPath } = expectBackgroundStart(result);

            expect(result.content).toContain("did not finish within its timeout");

            const notification = await waitForNotification();

            expectCompletedNotification(notification);
            expect(notification.text).toContain("timeout-background-ok");

            fs.rmSync(outputPath, { force: true });
            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );

    windowsOnly(
        "stops a background command when its timeout expires",
        async () => {
            const { setup, toolContext, waitForNotification } = createHarness();
            const { registration, tool } = await setup();
            const command = "ping -n 5 127.0.0.1 >nul & echo should-not-print";

            const result = await tool.execute(
                {
                    background: true,
                    command,
                    reason: REASON,
                    timeout: SHORT_TIMEOUT_MS
                },
                toolContext
            );

            const { outputPath } = expectBackgroundStart(result);
            const notification = await waitForNotification();

            expectCompletedNotification(notification);
            expect(notification.text).toContain(`Command timed out after ${String(SHORT_TIMEOUT_MS)} ms.`);
            expect(notification.text.endsWith("ms.\n</background-result>")).toBe(true);

            fs.rmSync(outputPath, { force: true });
            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );
});

describe("shell_unsandboxed background lifecycle", () => {
    windowsOnly(
        "stops a running background command when the plugin is disposed",
        async () => {
            const { setup, toolContext } = createHarness();
            const { registration, tool } = await setup();
            const result = await tool.execute(
                {
                    background: true,
                    command: "ping -n 5 127.0.0.1 >nul",
                    reason: REASON
                },
                toolContext
            );

            const { outputPath, pid } = expectBackgroundStart(result);

            await registration.dispose();
            await new Promise<void>((resolve) => {
                setTimeout(() => {
                    resolve();
                }, DISPOSE_WAIT_MS);
            });

            expect(fs.existsSync(outputPath)).toBe(false);
            expect(isProcessAlive(pid)).toBe(false);
        },
        TEST_TIMEOUT_MS
    );

    windowsOnly(
        "notifies the session when a background command cannot start",
        async () => {
            const missingShell = path.join(os.tmpdir(), `opencode-auto-approve-missing-${randomUUID()}.exe`);
            const { setup, toolContext, waitForNotification } = createHarness({ shell: missingShell });
            const { registration, tool } = await setup();
            const result = await tool.execute(
                {
                    background: true,
                    command: "echo nope",
                    reason: REASON
                },
                toolContext
            );

            const metadata = result.metadata ?? {};
            const outputPath = String(metadata["fullOutputPath"]);

            expect(result.content).toContain("Command moved to the background");

            const notification = await waitForNotification();

            expect(notification.text).toContain('state="error"');
            expect(notification.text).toContain("Unable to execute command");
            expect(fs.existsSync(outputPath)).toBe(false);

            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );
});

describe("shell_unsandboxed automations", () => {
    windowsOnly(
        "rejects background execution in automations",
        async () => {
            const { setup, toolContext } = createHarness({ automation: "auto_test" });
            const { registration, tool } = await setup();

            await expect(
                tool.execute(
                    {
                        background: true,
                        command: "echo nope",
                        reason: REASON
                    },
                    toolContext
                )
            ).rejects.toThrow("Background execution is not available in automations.");

            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );

    windowsOnly(
        "stops a timed out foreground command in automations",
        async () => {
            const { setup, toolContext } = createHarness({ automation: "auto_test" });
            const { registration, tool } = await setup();
            const result = await tool.execute(
                {
                    command: "ping -n 5 127.0.0.1 >nul",
                    reason: REASON,
                    timeout: SHORT_TIMEOUT_MS
                },
                toolContext
            );

            expect(result.content).toContain(`Command timed out after ${String(SHORT_TIMEOUT_MS)} ms.`);
            expect(result.content).not.toContain("Command moved to the background");
            expect(result.metadata?.["timedOut"]).toBe(true);

            await registration.dispose();
        },
        TEST_TIMEOUT_MS
    );
});
