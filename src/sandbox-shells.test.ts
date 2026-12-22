import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import { SUCCESS_EXIT_CODE, TEST_CONFIG_DIRECTORY, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MXC_CONFIG_ENV = "OPENCODE_AUTO_APPROVE_MXC_CONFIG";
const windowsOnly = process.platform === "win32" ? test : test.skip;
const linuxOnly = process.platform === "linux" ? test : test.skip;
const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const isWindows = process.platform === "win32";

const readFileCommand = (filePath: string): string => (isWindows ? `type "${filePath}"` : `cat "${filePath}"`);

interface RuntimeHarness {
    cleanup: () => void;
    runtime: MxcRuntime;
    workspace: string;
}

const createRuntimeHarness = (): RuntimeHarness => {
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

    return {
        cleanup: (): void => {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        },
        runtime,
        workspace
    };
};

const resolvePowerShell = (): string => {
    const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const pwsh = path.join(programFiles, "PowerShell", "7", "pwsh.exe");

    if (fs.existsSync(pwsh)) return pwsh;

    const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";

    return path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
};

describe("MXC shell compatibility", () => {
    supportedPlatform("denies reading the runtime directory", () => {
        const { cleanup, runtime, workspace } = createRuntimeHarness();

        try {
            const probe = createEvent(workspace);

            runtime.prepare(probe);

            const configPath = probe.env[MXC_CONFIG_ENV] ?? "";
            const { status } = runPrepared(runtime, createEvent(workspace, readFileCommand(configPath)));

            expect(status).not.toBe(SUCCESS_EXIT_CODE);
        } finally {
            cleanup();
        }
    });

    windowsOnly("runs PowerShell commands", () => {
        const { cleanup, runtime, workspace } = createRuntimeHarness();
        const powershell = resolvePowerShell();

        try {
            const { status } = runPrepared(runtime, createEvent(workspace, 'Write-Output "powershell-ok"', powershell));

            expect(status).toBe(SUCCESS_EXIT_CODE);
        } finally {
            cleanup();
        }
    });

    windowsOnly("runs cmd commands with quoted paths", () => {
        const { cleanup, runtime, workspace } = createRuntimeHarness();

        try {
            const { status } = runPrepared(
                runtime,
                createEvent(workspace, '"C:\\Windows\\System32\\cmd.exe" /c echo quoted-ok')
            );

            expect(status).toBe(SUCCESS_EXIT_CODE);
        } finally {
            cleanup();
        }
    });
});

describe("Linux shell compatibility", () => {
    linuxOnly("runs sh commands", () => {
        const { cleanup, runtime, workspace } = createRuntimeHarness();

        try {
            const { status } = runPrepared(runtime, createEvent(workspace, 'printf "%s\\n" "posix-ok"', "/bin/sh"));

            expect(status).toBe(SUCCESS_EXIT_CODE);
        } finally {
            cleanup();
        }
    });

    linuxOnly("rejects unsupported sandbox shells", () => {
        const { cleanup, runtime, workspace } = createRuntimeHarness();

        try {
            expect(() => {
                runtime.prepare(createEvent(workspace, "echo hi", "/usr/bin/pwsh"));
            }).toThrow("Unsupported shell for the MXC sandbox");
        } finally {
            cleanup();
        }
    });
});
