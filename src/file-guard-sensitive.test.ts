import { type Fixture, createEvent, createFixture, setupGuard } from "./file-guard-test-helpers";
import { canCreateDirectoryLink, createDirectoryLink } from "./symlink-test-helpers";
import { describe, expect, test } from "vitest";
import type { SandboxPathPolicy } from "./path-policy";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface GuardResult {
    effect: string;
    message?: string;
}

interface Outcome {
    path: string;
    read: GuardResult;
    edit: GuardResult;
}

const assertAllDenied = (outcomes: readonly Outcome[]): void => {
    for (const { path: target, read, edit } of outcomes) {
        expect(read.effect, target).toBe("deny");
        expect(read.message, target).toContain("Blocked by sandbox");
        expect(edit.effect, target).toBe("deny");
        expect(edit.message, target).toContain("Blocked by sandbox");
    }
};

const assertAllAllowed = (outcomes: readonly Outcome[]): void => {
    for (const { path: target, read, edit } of outcomes) {
        expect(read.effect, target).toBe("allow");
        expect(read.message, target).toBeUndefined();
        expect(edit.effect, target).toBe("allow");
        expect(edit.message, target).toBeUndefined();
    }
};

const HOME_DENIED_PATHS = [
    [".ssh", "id_rsa"],
    [".aws", "credentials"],
    [".env"],
    [".env.local"],
    [".npmrc"],
    [".kube", "config"],
    [".local", "share", "opencode", "auth.json"],
    [".local", "share", "opencode", "opencode.db"],
    [".local", "share", "opencode", "opencode.db-wal"]
].map((parts) => path.join(os.homedir(), ...parts));

const configuredXdgConfigHome = process.platform === "linux" ? (process.env["XDG_CONFIG_HOME"] ?? "") : "";
const CONFIG_HOME =
    configuredXdgConfigHome === "" ? path.join(os.homedir(), ".config") : path.resolve(configuredXdgConfigHome);

describe("file access guard built-in credential protection", () => {
    test("denies credential files and .env while allowing .env.example even when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const deniedPaths = [
                ".env",
                ".env.local",
                path.join(".env", "prod"),
                path.join("secrets", "token.txt"),
                path.join("Secrets", "token.txt"),
                path.join(".AWS", "credentials"),
                path.join("certs", "server.pem"),
                path.join("certs", "server.pem", "notes.txt"),
                path.join("certs", "server.p12"),
                path.join("keys", "auth.json"),
                path.join("keys", "credentials.json"),
                path.join("keys", "id_ed25519"),
                path.join("src", ".aws", "credentials"),
                path.join("src", ".kube", "config"),
                ...HOME_DENIED_PATHS
            ] as const;

            const deniedOutcomes = await Promise.all(
                deniedPaths.map(async (deniedPath) => ({
                    edit: await evaluate(createEvent("edit", [deniedPath])),
                    path: deniedPath,
                    read: await evaluate(createEvent("read", [deniedPath]))
                }))
            );

            assertAllDenied(deniedOutcomes);

            const allowedPaths = [".env.example", path.join("keys", "id_ed25519.pub")] as const;
            const allowedOutcomes = await Promise.all(
                allowedPaths.map(async (allowedPath) => ({
                    edit: await evaluate(createEvent("edit", [allowedPath])),
                    path: allowedPath,
                    read: await evaluate(createEvent("read", [allowedPath]))
                }))
            );

            assertAllAllowed(allowedOutcomes);

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("protects workspace and home agent config paths from writes while allowing reads", async () => {
        const fixture = createFixture();
        const policy: SandboxPathPolicy = {
            ...fixture.policy,
            readonlyPaths: [fixture.readonlyDirectory, os.homedir()]
        };

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, policy, "allow");
            const protectedPaths = [
                path.join(".git", "config"),
                path.join(".claude", "settings.json"),
                path.join(".CLAUDE", "settings.json"),
                path.join(".codex", "config.toml"),
                path.join(".agents", "instructions.md"),
                path.join(".opencode", "config.json"),
                "opencode.json",
                "opencode.jsonc",
                path.join("packages", "app", ".mcp.json"),
                path.join(os.homedir(), ".claude", "settings.json"),
                path.join(os.homedir(), ".codex", "config.toml"),
                path.join(CONFIG_HOME, "opencode", "opencode.json")
            ] as const;

            const outcomes = await Promise.all(
                protectedPaths.map(async (protectedPath) => ({
                    edit: await evaluate(createEvent("edit", [protectedPath])),
                    path: protectedPath,
                    read: await evaluate(createEvent("read", [protectedPath]))
                }))
            );

            for (const { path: target, read, edit } of outcomes) {
                expect(read.effect, target).toBe("allow");
                expect(edit.effect, target).toBe("deny");
                expect(edit.message, target).toContain("Blocked by sandbox");
            }

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

const symlinkTest = canCreateDirectoryLink ? test : test.skip;

const createSymlinkFixture = (): Fixture => {
    const fixture = createFixture();
    const exampleDirectory = path.join(fixture.workspace, ".env.example");
    const secretDirectory = path.join(fixture.workspace, ".env");
    const protectedConfigDirectory = path.join(fixture.workspace, ".git");

    fs.mkdirSync(exampleDirectory);
    fs.mkdirSync(secretDirectory);
    fs.mkdirSync(protectedConfigDirectory);
    fs.writeFileSync(path.join(protectedConfigDirectory, "config"), "config", "utf8");
    createDirectoryLink(exampleDirectory, path.join(fixture.workspace, ".env.local"));
    createDirectoryLink(secretDirectory, path.join(fixture.workspace, "secret-link.txt"));
    createDirectoryLink(protectedConfigDirectory, path.join(fixture.workspace, "config-link.txt"));

    return fixture;
};

describe("file access guard built-in protection symlinks", () => {
    symlinkTest("denies symlinks that name or resolve to blocked paths", async () => {
        const fixture = createSymlinkFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const named = await evaluate(createEvent("read", [".env.local"]));
            const resolved = await evaluate(createEvent("read", ["secret-link.txt"]));
            const protectedEdit = await evaluate(createEvent("edit", [path.join("config-link.txt", "config")]));

            expect(named.effect).toBe("deny");
            expect(resolved.effect).toBe("deny");
            expect(protectedEdit.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
