import { createSandboxPathPolicy, createSearchPathPolicy } from "./path-policy";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const normalized = (value: string): string => value.replaceAll("\\", "/").toLowerCase();

const FIXTURE_FILES = [
    ".env",
    ".env.local",
    ".env.example",
    path.join("secrets", "token.txt"),
    path.join("certs", "server.pem"),
    path.join("certs", "server.p12"),
    path.join("keys", "auth.json"),
    path.join("keys", "credentials.json"),
    path.join("keys", "id_ed25519"),
    path.join("keys", "id_ed25519.pub"),
    path.join("src", ".aws", "credentials"),
    path.join(".git", "config"),
    path.join(".claude", "settings.json"),
    path.join("packages", "app", ".mcp.json"),
    "opencode.json",
    "visible.txt"
] as const;

const createFixture = (): {
    configDirectory: string;
    cleanup: () => void;
    runtimeDirectory: string;
    workspace: string;
} => {
    const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "path-policy-secrets-test-")));

    for (const file of FIXTURE_FILES) {
        const absolute = path.join(workspace, file);

        fs.mkdirSync(path.dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, "content", "utf8");
    }

    return {
        cleanup: (): void => {
            fs.rmSync(workspace, { force: true, recursive: true });
        },
        configDirectory: path.join(workspace, "config"),
        runtimeDirectory: path.join(workspace, "runtime"),
        workspace
    };
};

describe("createSandboxPathPolicy built-in restrictions", () => {
    test("restricts built-in credential paths and protected workspace config", () => {
        const fixture = createFixture();

        try {
            const policy = createSandboxPathPolicy(
                fixture.workspace,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: []
                },
                { configDirectory: fixture.configDirectory, runtimeDirectory: fixture.runtimeDirectory }
            );

            const absolute = (file: string): string => normalized(path.join(fixture.workspace, file));
            const denied = policy.deniedPaths.map(normalized);
            const readonly = policy.readonlyPaths.map(normalized);
            const protectedPaths = policy.writeProtectedPaths.map(normalized);

            expect(denied).toEqual(
                expect.arrayContaining([
                    normalized(path.join(os.homedir(), ".ssh")),
                    normalized(path.join(os.homedir(), ".aws")),
                    absolute("secrets"),
                    absolute(path.join("certs", "server.pem")),
                    absolute(path.join("certs", "server.p12")),
                    absolute(path.join("keys", "auth.json")),
                    absolute(path.join("keys", "credentials.json")),
                    absolute(path.join("keys", "id_ed25519")),
                    absolute(path.join("src", ".aws"))
                ])
            );

            expect(denied).not.toEqual(
                expect.arrayContaining([
                    absolute(path.join("keys", "id_ed25519.pub")),
                    absolute(".env"),
                    absolute("visible.txt")
                ])
            );

            expect(readonly).toEqual(
                expect.arrayContaining([
                    normalized(path.join(os.homedir(), ".npmrc")),
                    normalized(path.join(os.homedir(), ".claude")),
                    absolute(".env"),
                    absolute(".env.local"),
                    absolute(".git"),
                    absolute(".claude"),
                    absolute(path.join("packages", "app", ".mcp.json")),
                    absolute("opencode.json")
                ])
            );

            expect(readonly).not.toContain(absolute(".env.example"));

            expect(protectedPaths).toEqual(
                expect.arrayContaining([
                    absolute(".git"),
                    absolute(".claude"),
                    absolute(path.join("packages", "app", ".mcp.json")),
                    absolute("opencode.json")
                ])
            );

            expect(protectedPaths).not.toContain(absolute(".env"));
        } finally {
            fixture.cleanup();
        }
    });
});

describe("createSandboxPathPolicy user path overrides", () => {
    test("does not allow user readwritePaths to override fixed restrictions", () => {
        const fixture = createFixture();

        try {
            const policy = createSandboxPathPolicy(
                fixture.workspace,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: [".env", path.join("packages", "app", ".mcp.json"), "docs"]
                },
                { configDirectory: fixture.configDirectory, runtimeDirectory: fixture.runtimeDirectory }
            );

            const absolute = (file: string): string => normalized(path.join(fixture.workspace, file));
            const readwrite = policy.readwritePaths.map(normalized);
            const readonly = policy.readonlyPaths.map(normalized);

            expect(readwrite).toContain(absolute("docs"));
            expect(readwrite).not.toContain(absolute(".env"));
            expect(readwrite).not.toContain(absolute(path.join("packages", "app", ".mcp.json")));
            expect(readonly).toContain(absolute(".env"));
            expect(readonly).toContain(absolute(path.join("packages", "app", ".mcp.json")));
        } finally {
            fixture.cleanup();
        }
    });
});

describe("createSearchPathPolicy", () => {
    test("keeps only the runtime directory denied so ripgrep can traverse filtered credential paths", () => {
        const fixture = createFixture();

        try {
            const policy = createSandboxPathPolicy(
                fixture.workspace,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: []
                },
                { configDirectory: fixture.configDirectory, runtimeDirectory: fixture.runtimeDirectory }
            );

            const searchPolicy = createSearchPathPolicy(policy, fixture.runtimeDirectory);

            expect(searchPolicy.deniedPaths.map(normalized)).toEqual([normalized(fixture.runtimeDirectory)]);
            expect(searchPolicy.readonlyPaths).toEqual(policy.readonlyPaths);
            expect(searchPolicy.readwritePaths).toEqual(policy.readwritePaths);
        } finally {
            fixture.cleanup();
        }
    });
});
