import { MXC_CONFIG_ENV, MXC_LAUNCH_ENV } from "./mxc.js";
import { describe, expect, test } from "vitest";
import { createMxcRuntime } from "./sandbox.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shellInvocation } from "./shell.js";
import { spawnSync } from "node:child_process";
import { type } from "arktype";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const CMD_SHELL = "C:\\Windows\\System32\\cmd.exe";
const SUCCESS_EXIT_CODE = 0;

const mxcConfigSchema = type({
    filesystem: {
        deniedPaths: "string[]",
        readonlyPaths: "string[]",
        readwritePaths: "string[]"
    },
    network: {
        egress: {
            default: "string"
        },
        ingress: {
            default: "string"
        }
    },
    process: {
        env: "string[]"
    },
    processContainer: {
        capabilities: "string[]"
    },
    ui: {
        clipboard: "string",
        disable: "boolean",
        injection: "boolean"
    }
});

const jsonSchema = type("string.json.parse");

type MxcConfig = typeof mxcConfigSchema.infer;

interface ShellTestEvent {
    command: string;
    cwd: string;
    env: Record<string, string | undefined>;
    shell: string;
    timeout: number;
}

interface TestRuntime {
    prepare(event: ShellTestEvent): void;
}

interface SpawnResult {
    status: number | null;
    stderr: string;
    stdout: string;
}

const createEvent = (workspace: string, command = "echo hi", shell = CMD_SHELL): ShellTestEvent => ({
    command,
    cwd: workspace,
    env: { ...process.env },
    shell,
    timeout: 0
});

const readConfig = (configPath: string): MxcConfig =>
    mxcConfigSchema.assert(jsonSchema.assert(fs.readFileSync(configPath, "utf8")));

const expectSandboxPolicy = (config: MxcConfig, workspace: string, runtimeDirectory: string): void => {
    expect(config.filesystem.readwritePaths).toContain(path.resolve(workspace));
    expect(config.filesystem.readwritePaths).toContain(path.resolve(workspace, "readwrite-extra"));
    expect(config.filesystem.readonlyPaths).toContain(os.homedir());
    expect(config.filesystem.readonlyPaths).toContain(path.resolve(workspace, "readonly-extra"));
    expect(config.filesystem.deniedPaths).toContain(runtimeDirectory);
    expect(config.network.egress.default).toBe("deny");
    expect(config.network.ingress.default).toBe("deny");
    expect(config.processContainer.capabilities).toEqual([]);
    expect(config.ui.clipboard).toBe("none");
    expect(config.ui.injection).toBe(false);
};

const runPrepared = (runtime: TestRuntime, event: ShellTestEvent): SpawnResult => {
    runtime.prepare(event);

    const invocation = shellInvocation(event.shell, event.command);
    const result = spawnSync(event.shell, invocation.args, {
        cwd: event.cwd,
        encoding: "utf8",
        env: event.env,
        windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });

    return {
        status: result.status,
        stderr: result.stderr,
        stdout: result.stdout
    };
};

describe("MXC runtime configuration", () => {
    windowsOnly("prepares sandbox policy and protects internal configuration", () => {
        const workspace = process.cwd();
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: ["readonly-extra"],
            readwritePaths: ["readwrite-extra"]
        });

        try {
            const event = createEvent(workspace);

            event.env["TEST_SECRET"] = "secret-value";
            runtime.prepare(event);

            const configPath = event.env[MXC_CONFIG_ENV] ?? "";
            const config = readConfig(configPath);

            expect(event.shell).toBe(CMD_SHELL);
            expect(event.command).toBe(`%${MXC_LAUNCH_ENV}%`);
            expectSandboxPolicy(config, workspace, path.dirname(configPath));
            expect(config.process.env).toContain("TEST_SECRET=secret-value");
            expect(config.process.env.some((entry) => entry.toUpperCase().startsWith(`${MXC_CONFIG_ENV}=`))).toBe(
                false
            );

            expect(config.process.env.some((entry) => entry.toUpperCase().startsWith(`${MXC_LAUNCH_ENV}=`))).toBe(
                false
            );
        } finally {
            runtime.dispose();
        }
    });

    windowsOnly("removes the runtime directory on dispose", () => {
        const runtime = createMxcRuntime(process.cwd(), {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        try {
            const event = createEvent(process.cwd());

            runtime.prepare(event);

            const runtimeDirectory = path.dirname(event.env[MXC_CONFIG_ENV] ?? "");

            runtime.dispose();

            expect(fs.existsSync(runtimeDirectory)).toBe(false);
        } finally {
            runtime.dispose();
        }
    });

    windowsOnly("allows outbound network only when configured", () => {
        const runtime = createMxcRuntime(process.cwd(), {
            network: "allow",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        try {
            const event = createEvent(process.cwd());

            runtime.prepare(event);

            const config = readConfig(event.env[MXC_CONFIG_ENV] ?? "");

            expect(config.network.egress.default).toBe("allow");
            expect(config.network.ingress.default).toBe("deny");
            expect(config.processContainer.capabilities).toContain("internetClient");
        } finally {
            runtime.dispose();
        }
    });
});

describe("MXC path policy", () => {
    windowsOnly("keeps the workspace writable when it is also on PATH", () => {
        const originalPath = process.env["PATH"];
        const workspace = process.cwd();

        process.env["PATH"] = `${workspace};${originalPath ?? ""}`;

        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [""],
            readwritePaths: []
        });

        try {
            const event = createEvent(workspace);

            runtime.prepare(event);

            const config = readConfig(event.env[MXC_CONFIG_ENV] ?? "");

            expect(config.filesystem.readwritePaths).toContain(path.resolve(workspace));
            expect(config.filesystem.readonlyPaths).not.toContain(path.resolve(workspace));
        } finally {
            if (typeof originalPath === "undefined") {
                delete process.env["PATH"];
            } else {
                process.env["PATH"] = originalPath;
            }

            runtime.dispose();
        }
    });
});

describe("MXC file access enforcement", () => {
    windowsOnly("allows workspace and temp writes while denying home writes", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        const homeFile = path.join(os.homedir(), `opencode-auto-approve-deny-${String(process.pid)}.txt`);
        const workspaceFile = path.join(workspace, "workspace.txt");
        const tempFile = path.join(os.tmpdir(), `opencode-auto-approve-write-${String(process.pid)}.txt`);

        try {
            const workspaceResult = runPrepared(runtime, createEvent(workspace, `echo ok> "${workspaceFile}"`));
            const tempResult = runPrepared(runtime, createEvent(workspace, `echo tmp> "${tempFile}"`));
            const homeResult = runPrepared(runtime, createEvent(workspace, `echo no> "${homeFile}"`));

            expect(workspaceResult.status).toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(workspaceFile)).toBe(true);
            expect(tempResult.status).toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(tempFile)).toBe(true);
            expect(homeResult.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(homeFile)).toBe(false);
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
            fs.rmSync(tempFile, { force: true });
            fs.rmSync(homeFile, { force: true });
        }
    });

    windowsOnly("allows reading home files", () => {
        const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
        const runtime = createMxcRuntime(workspace, {
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });

        const homeFile = path.join(os.homedir(), `opencode-auto-approve-read-${String(process.pid)}.txt`);

        fs.writeFileSync(homeFile, "home-read-ok", "utf8");

        try {
            const result = runPrepared(runtime, createEvent(workspace, `type "${homeFile}"`));

            expect(result.status).toBe(SUCCESS_EXIT_CODE);
            expect(result.stdout).toContain("home-read-ok");
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
            fs.rmSync(homeFile, { force: true });
        }
    });
});
