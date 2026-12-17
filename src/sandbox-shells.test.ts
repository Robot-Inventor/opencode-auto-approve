import { SUCCESS_EXIT_CODE, TEST_CONFIG_DIRECTORY, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import { MXC_CONFIG_ENV } from "./mxc";
import { createMxcRuntime } from "./sandbox";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const windowsOnly = process.platform === "win32" ? test : test.skip;

const resolvePowerShell = (): string => {
    const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const pwsh = path.join(programFiles, "PowerShell", "7", "pwsh.exe");

    if (fs.existsSync(pwsh)) return pwsh;

    const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";

    return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
};

describe("MXC shell compatibility", () => {
    windowsOnly("denies reading the runtime directory", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: [],
                readwritePaths: []
            },
            TEST_CONFIG_DIRECTORY
        );

        try {
            const probe = createEvent(workspace);

            runtime.prepare(probe);

            const configPath = probe.env[MXC_CONFIG_ENV] ?? "";
            const { status } = runPrepared(runtime, createEvent(workspace, `type "${configPath}"`));

            expect(status).not.toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    windowsOnly("runs PowerShell commands", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: [],
                readwritePaths: []
            },
            TEST_CONFIG_DIRECTORY
        );

        const powershell = resolvePowerShell();

        try {
            const { status } = runPrepared(runtime, createEvent(workspace, 'Write-Output "powershell-ok"', powershell));

            expect(status).toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    windowsOnly("runs cmd commands with quoted paths", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: [],
                readwritePaths: []
            },
            TEST_CONFIG_DIRECTORY
        );

        try {
            const { status } = runPrepared(
                runtime,
                createEvent(workspace, '"C:\\Windows\\System32\\cmd.exe" /c echo quoted-ok')
            );

            expect(status).toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});
