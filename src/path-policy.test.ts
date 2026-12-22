import {
    type SandboxPathPolicy,
    createSandboxPathPolicy,
    isPathAllowed,
    resolveRealPath,
    resolveRequestedPath
} from "./path-policy";
import { canCreateDirectoryLink, createDirectoryLink } from "./symlink-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const normalized = (value: string): string => value.replaceAll("\\", "/").toLowerCase();

const symlinkTest = canCreateDirectoryLink ? test : test.skip;

describe("createSandboxPathPolicy", () => {
    test("builds the same path scopes as the MXC configuration", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "path-policy-test-")));
        const runtimeDirectory = path.join(workspace, "runtime");

        try {
            const policy = createSandboxPathPolicy(
                workspace,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: ["docs"],
                    readwritePaths: ["writable"]
                },
                { configDirectory: path.join(workspace, "config"), runtimeDirectory }
            );

            expect(policy.readwritePaths).toContain(path.resolve(workspace));
            expect(policy.readwritePaths).toContain(fs.realpathSync.native(os.tmpdir()));
            expect(policy.readwritePaths).toContain(path.resolve(workspace, "writable"));
            expect(policy.readonlyPaths).toContain(path.resolve(workspace, "docs"));
            expect(policy.deniedPaths).toContain(path.resolve(runtimeDirectory));
        } finally {
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    symlinkTest("resolves a linked workspace to its final target", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "path-policy-link-test-")));
        const workspace = path.join(root, "workspace");
        const link = path.join(root, "link");
        const runtimeDirectory = path.join(root, "runtime");

        fs.mkdirSync(workspace);
        createDirectoryLink(workspace, link);

        try {
            const policy = createSandboxPathPolicy(
                link,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: []
                },
                { configDirectory: path.join(root, "config"), runtimeDirectory }
            );

            const target = path.join(workspace, "file.txt");

            expect(policy.readwritePaths.map(normalized)).toEqual(
                expect.arrayContaining([normalized(workspace), normalized(link)])
            );

            expect(isPathAllowed(policy, resolveRealPath(target), "write")).toBe(true);
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    test("keeps the sandbox config directory read-only regardless of user paths", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "path-policy-config-test-")));
        const runtimeDirectory = path.join(workspace, "runtime");
        const configDirectory = path.join(workspace, "config");
        const configFile = path.join(configDirectory, "config.json");

        fs.mkdirSync(configDirectory);
        fs.writeFileSync(configFile, "{}", "utf8");

        try {
            const policy = createSandboxPathPolicy(
                workspace,
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: [path.relative(workspace, configDirectory), path.relative(workspace, configFile)]
                },
                { configDirectory, runtimeDirectory }
            );

            expect(isPathAllowed(policy, resolveRealPath(configFile), "read")).toBe(true);
            expect(isPathAllowed(policy, resolveRealPath(configFile), "write")).toBe(false);
            expect(policy.readonlyPaths.map(normalized)).toContain(normalized(configDirectory));
            expect(policy.readwritePaths.map(normalized)).not.toContain(normalized(configDirectory));
            expect(policy.readwritePaths.map(normalized)).not.toContain(normalized(configFile));
        } finally {
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});

describe("isPathAllowed", () => {
    const root = path.resolve(os.tmpdir(), "sandbox-policy-sample");
    const policy: SandboxPathPolicy = {
        deniedPaths: [path.join(root, "readwrite", "denied")],
        hardLinkedPaths: [],
        readonlyPaths: [path.join(root, "readonly"), path.join(root, "readwrite", "readonly-child")],
        readwritePaths: [path.join(root, "readwrite")],
        writeProtectedPaths: []
    };

    test("allows reads and writes inside readwrite paths", () => {
        const target = path.join(root, "readwrite", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(true);
        expect(isPathAllowed(policy, target, "write")).toBe(true);
    });

    test("allows reads but not writes inside readonly paths", () => {
        const target = path.join(root, "readonly", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(true);
        expect(isPathAllowed(policy, target, "write")).toBe(false);
    });

    test("prefers nested readonly paths over parent readwrite paths", () => {
        const target = path.join(root, "readwrite", "readonly-child", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(true);
        expect(isPathAllowed(policy, target, "write")).toBe(false);
    });

    test("denies reads and writes inside denied paths", () => {
        const target = path.join(root, "readwrite", "denied", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(false);
        expect(isPathAllowed(policy, target, "write")).toBe(false);
    });

    test("denies paths outside all configured scopes", () => {
        const target = path.join(root, "other", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(false);
        expect(isPathAllowed(policy, target, "write")).toBe(false);
    });

    test("does not match sibling paths sharing a name prefix", () => {
        const target = path.join(root, "readwrite2", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(false);
    });

    test("treats dot-prefixed child names as inside a scope", () => {
        const target = path.join(root, "readwrite", "..env", "file.txt");

        expect(isPathAllowed(policy, target, "read")).toBe(true);
        expect(isPathAllowed(policy, target, "write")).toBe(true);
    });
});

describe("resolveRequestedPath", () => {
    test("expands home-relative paths", () => {
        expect(normalized(resolveRequestedPath("~/file.txt", process.cwd()))).toBe(
            normalized(path.join(os.homedir(), "file.txt"))
        );
    });

    test("resolves relative paths from the workspace", () => {
        expect(resolveRequestedPath("file.txt", process.cwd())).toBe(path.resolve(process.cwd(), "file.txt"));
    });
});

describe("resolveRealPath", () => {
    test("resolves paths that do not exist yet", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "realpath-test-")));
        const target = path.join(root, "missing", "file.txt");

        try {
            expect(normalized(resolveRealPath(target))).toBe(normalized(target));
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    symlinkTest("resolves directory junctions to their final target", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "realpath-link-test-")));
        const targetDirectory = path.join(root, "target");
        const linkDirectory = path.join(root, "link");

        fs.mkdirSync(targetDirectory);
        createDirectoryLink(targetDirectory, linkDirectory);

        try {
            expect(normalized(resolveRealPath(path.join(linkDirectory, "file.txt")))).toBe(
                normalized(path.join(targetDirectory, "file.txt"))
            );
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    symlinkTest("resolves links whose target does not exist yet", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "realpath-dangling-test-")));
        const targetDirectory = path.join(root, "missing-target");
        const linkDirectory = path.join(root, "link");

        createDirectoryLink(targetDirectory, linkDirectory);

        try {
            expect(normalized(resolveRealPath(path.join(linkDirectory, "new.txt")))).toBe(
                normalized(path.join(targetDirectory, "new.txt"))
            );
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});
