import { describe, expect, test } from "vitest";
import { MXC_CONFIG_ENV } from "./mxc.js";
import { createMxcRuntime } from "./sandbox.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shellInvocation } from "./shell.js";
import { spawnSync } from "node:child_process";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const CMD_SHELL = "C:\\Windows\\System32\\cmd.exe";
const SUCCESS_EXIT_CODE = 0;

const resolvePowerShell = (): string => {
    const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const pwsh = path.join(programFiles, "PowerShell", "7", "pwsh.exe");

    if (fs.existsSync(pwsh)) return pwsh;

    const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";

    return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
};

interface ShellTestEvent {
    command: string;
    cwd: string;
    env: Record<string, string | undefined>;
    shell: string;
    timeout: number;
}

const createEvent = (workspace: string, command = "echo hi", shell = CMD_SHELL): ShellTestEvent => ({
    command,
    cwd: workspace,
    env: { ...process.env },
    shell,
    timeout: 0
});

const runPrepared = (runtime: { prepare(event: ShellTestEvent): void }, event: ShellTestEvent): number | null => {
    runtime.prepare(event);

    const invocation = shellInvocation(event.shell, event.command);

    return spawnSync(event.shell, invocation.args, {
        cwd: event.cwd,
        encoding: "utf8",
        env: event.env,
        windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments
    }).status;
};

describe("MXC shell compatibility", () => {
    windowsOnly("denies reading the runtime directory", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        try {
            const probe = createEvent(workspace);

            runtime.prepare(probe);

            const configPath = probe.env[MXC_CONFIG_ENV] ?? "";
            const result = runPrepared(runtime, createEvent(workspace, `type "${configPath}"`));

            expect(result).not.toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    windowsOnly("runs PowerShell commands", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        const powershell = resolvePowerShell();

        try {
            const result = runPrepared(runtime, createEvent(workspace, 'Write-Output "powershell-ok"', powershell));

            expect(result).toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    windowsOnly("runs cmd commands with quoted paths", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        try {
            const result = runPrepared(
                runtime,
                createEvent(workspace, '"C:\\Windows\\System32\\cmd.exe" /c echo quoted-ok')
            );

            expect(result).toBe(SUCCESS_EXIT_CODE);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});
