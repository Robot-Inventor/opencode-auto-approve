import {
    DEFAULT_SANDBOX_SHELL,
    SUCCESS_EXIT_CODE,
    TEST_CONFIG_DIRECTORY,
    createEvent,
    createTempWorkspace,
    runPrepared
} from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import { createMxcRuntime } from "./sandbox";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type } from "arktype";

const MXC_CONFIG_ENV = "OPENCODE_AUTO_APPROVE_MXC_CONFIG";
const MXC_LAUNCH_ENV = "OPENCODE_AUTO_APPROVE_MXC_LAUNCH";
const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const isWindows = process.platform === "win32";

const readFileCommand = (filePath: string): string => (isWindows ? `type "${filePath}"` : `cat "${filePath}"`);

const mxcConfigSchema = type({
    containment: "string",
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
    "processContainer?": {
        capabilities: "string[]"
    },
    "ui?": {
        clipboard: "string",
        disable: "boolean",
        injection: "boolean"
    }
});

const jsonSchema = type("string.json.parse");

type MxcConfig = typeof mxcConfigSchema.infer;

const readConfig = (configPath: string): MxcConfig =>
    mxcConfigSchema.assert(jsonSchema.assert(fs.readFileSync(configPath, "utf8")));

const expectSandboxPolicy = (config: MxcConfig, workspace: string, runtimeDirectory: string): void => {
    expect(config.containment).toBe(isWindows ? "processcontainer" : "bubblewrap");
    expect(config.filesystem.readwritePaths).toContain(path.resolve(workspace));
    expect(config.filesystem.readwritePaths).toContain(path.resolve(workspace, "readwrite-extra"));
    expect(config.filesystem.readonlyPaths).toContain(os.homedir());
    expect(config.filesystem.readonlyPaths).toContain(path.resolve(workspace, "readonly-extra"));
    expect(config.filesystem.deniedPaths).toContain(runtimeDirectory);
    expect(config.network.egress.default).toBe("deny");
    expect(config.network.ingress.default).toBe("deny");

    if (isWindows) {
        expect(config.processContainer?.capabilities).toEqual([]);
        expect(config.ui?.clipboard).toBe("none");
        expect(config.ui?.injection).toBe(false);
    } else {
        expect(config.processContainer).toBeUndefined();
        expect(config.ui).toBeUndefined();
    }
};

describe("MXC runtime configuration", () => {
    supportedPlatform("prepares sandbox policy and protects internal configuration", () => {
        const workspace = createTempWorkspace("readonly-extra", "readwrite-extra");
        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: ["readonly-extra"],
                readwritePaths: ["readwrite-extra"]
            },
            TEST_CONFIG_DIRECTORY
        );

        try {
            const event = createEvent(workspace);

            event.env["TEST_SECRET"] = "secret-value";
            runtime.prepare(event);

            const configPath = event.env[MXC_CONFIG_ENV] ?? "";
            const config = readConfig(configPath);

            expect(event.shell).toBe(DEFAULT_SANDBOX_SHELL);

            if (isWindows) {
                expect(event.command).toBe(`%${MXC_LAUNCH_ENV}%`);
            } else {
                expect(event.command).toContain("lxc-exec");
                expect(event.command).toContain(configPath);
            }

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
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    supportedPlatform("removes the runtime directory on dispose", () => {
        const runtime = createMxcRuntime(
            process.cwd(),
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
            const event = createEvent(process.cwd());

            runtime.prepare(event);

            const runtimeDirectory = path.dirname(event.env[MXC_CONFIG_ENV] ?? "");

            runtime.dispose();

            expect(fs.existsSync(runtimeDirectory)).toBe(false);
        } finally {
            runtime.dispose();
        }
    });
});

describe("MXC network policy", () => {
    supportedPlatform("allows outbound network only when configured", () => {
        const runtime = createMxcRuntime(
            process.cwd(),
            {
                autoApprove: false,
                network: "allow",
                onUnpermittedPath: "deny",
                readonlyPaths: [],
                readwritePaths: []
            },
            TEST_CONFIG_DIRECTORY
        );

        try {
            const event = createEvent(process.cwd());

            runtime.prepare(event);

            const config = readConfig(event.env[MXC_CONFIG_ENV] ?? "");

            expect(config.network.egress.default).toBe("allow");
            expect(config.network.ingress.default).toBe("deny");

            if (isWindows) {
                expect(config.processContainer?.capabilities).toContain("internetClient");
            }

            const result = runPrepared(runtime, createEvent(process.cwd(), "echo network-ok"));

            expect(result.status).toBe(SUCCESS_EXIT_CODE);
            expect(result.stdout).toContain("network-ok");
        } finally {
            runtime.dispose();
        }
    });
});

describe("MXC path policy", () => {
    supportedPlatform("keeps the workspace writable when it is also on PATH", () => {
        const originalPath = process.env["PATH"];
        const workspace = process.cwd();

        process.env["PATH"] = `${workspace}${path.delimiter}${originalPath ?? ""}`;

        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: [""],
                readwritePaths: []
            },
            TEST_CONFIG_DIRECTORY
        );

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
    supportedPlatform("allows workspace and temp writes while denying home writes", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-")));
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

    supportedPlatform("allows reading home files", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-")));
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

        const homeFile = path.join(os.homedir(), `opencode-auto-approve-read-${String(process.pid)}.txt`);

        fs.writeFileSync(homeFile, "home-read-ok", "utf8");

        try {
            const result = runPrepared(runtime, createEvent(workspace, readFileCommand(homeFile)));

            expect(result.status).toBe(SUCCESS_EXIT_CODE);
            expect(result.stdout).toContain("home-read-ok");
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
            fs.rmSync(homeFile, { force: true });
        }
    });
});
