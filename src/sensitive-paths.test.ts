import type * as sensitivePaths from "./sensitive-paths";
import { afterEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EMPTY_RESTRICTIONS = {
    deniedPaths: [],
    hardLinkedPaths: [],
    protectedPaths: [],
    readonlyPaths: []
} as const;

const temporaryDirectories = new Set<string>();

const homeEnvironmentKeys = ["HOME", "USERPROFILE"] as const;

const originalHomeEnvironment = new Map(homeEnvironmentKeys.map((key) => [key, process.env[key]]));

const createTemporaryHome = (): string => {
    const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-home-")));

    fs.mkdirSync(path.join(home, "secrets"));
    fs.writeFileSync(path.join(home, ".env"), "SECRET=1", "utf8");

    temporaryDirectories.add(home);

    return home;
};

const loadScannerWithHomeDirectory = async (home: string): Promise<typeof sensitivePaths> => {
    for (const key of homeEnvironmentKeys) {
        process.env[key] = home;
    }

    vi.resetModules();

    return await import("./sensitive-paths");
};

const createTemporaryWorkspace = (): string => {
    const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-scan-")));

    fs.mkdirSync(path.join(workspace, "secrets"));
    fs.writeFileSync(path.join(workspace, ".env"), "SECRET=1", "utf8");
    fs.writeFileSync(path.join(workspace, "opencode.json"), "{}", "utf8");

    temporaryDirectories.add(workspace);

    return workspace;
};

afterEach(() => {
    for (const key of homeEnvironmentKeys) {
        const original = originalHomeEnvironment.get(key);

        if (typeof original === "undefined") {
            Reflect.deleteProperty(process.env, key);
        } else {
            process.env[key] = original;
        }
    }

    for (const directory of temporaryDirectories) {
        fs.rmSync(directory, { force: true, recursive: true });
    }

    temporaryDirectories.clear();
    vi.resetModules();
});

describe("scanWorkspaceRestrictions", () => {
    test("skips a workspace that is the home directory", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);

        expect(scanWorkspaceRestrictions(home)).toEqual(EMPTY_RESTRICTIONS);
    });

    test("skips a workspace that contains the home directory", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);

        expect(scanWorkspaceRestrictions(path.dirname(home))).toEqual(EMPTY_RESTRICTIONS);
    });

    test("skips a filesystem root workspace", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);

        expect(scanWorkspaceRestrictions(path.parse(home).root)).toEqual(EMPTY_RESTRICTIONS);
    });

    test("still scans a workspace that does not contain the home directory", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.deniedPaths).toContain(path.join(workspace, "secrets"));
        expect(restrictions.readonlyPaths).toContain(path.join(workspace, ".env"));
        expect(restrictions.protectedPaths).toContain(path.join(workspace, "opencode.json"));
    });

    test("still scans a workspace inside the home directory", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);

        const project = path.join(home, "project");

        fs.mkdirSync(path.join(project, "secrets"), { recursive: true });
        fs.writeFileSync(path.join(project, ".env"), "SECRET=1", "utf8");

        const restrictions = scanWorkspaceRestrictions(project);

        expect(restrictions.deniedPaths).toContain(path.join(project, "secrets"));
        expect(restrictions.readonlyPaths).toContain(path.join(project, ".env"));
    });

    test("skips dependency and build output directories", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();

        for (const directory of [
            ".venv",
            "venv",
            ".tox",
            ".nox",
            "__pycache__",
            ".mypy_cache",
            ".pytest_cache",
            ".ruff_cache",
            "bin",
            "target",
            "build",
            "dist",
            "out",
            "obj",
            "vendor",
            "deps",
            "_build",
            ".build",
            ".dart_tool",
            ".gradle",
            "Pods",
            "bower_components",
            "DerivedData",
            ".terraform"
        ]) {
            const packageDirectory = path.join(workspace, directory, "certifi");

            fs.mkdirSync(packageDirectory, { recursive: true });
            fs.writeFileSync(path.join(packageDirectory, "cacert.pem"), "CA BUNDLE", "utf8");
        }

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.deniedPaths.filter((value) => value.endsWith(".pem"))).toEqual([]);
    });
});

describe("scanWorkspaceRestrictions hard links", () => {
    test("reports no extra hard links for ordinary files", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.hardLinkedPaths).toEqual([]);
    });

    test("reports a hard-linked .git/config file", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();
        const gitConfig = path.join(workspace, ".git", "config");

        fs.mkdirSync(path.join(workspace, ".git"));
        fs.writeFileSync(gitConfig, "[core]", "utf8");
        fs.linkSync(gitConfig, path.join(workspace, "config-alias.txt"));

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.hardLinkedPaths).toContain(gitConfig);
    });

    test("reports a hard-linked .env file", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();
        const envFile = path.join(workspace, ".env");

        fs.linkSync(envFile, path.join(workspace, ".env-alias"));

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.hardLinkedPaths).toContain(envFile);
    });

    test("reports a hard-linked credential file inside a credential directory", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();
        const keyFile = path.join(workspace, "secrets", "key.pem");

        fs.writeFileSync(keyFile, "KEY", "utf8");
        fs.linkSync(keyFile, path.join(workspace, "key-alias.pem"));

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.hardLinkedPaths).toContain(keyFile);
    });

    test("ignores hard links inside git object stores created by clone --local or LFS", async () => {
        const home = createTemporaryHome();
        const { scanWorkspaceRestrictions } = await loadScannerWithHomeDirectory(home);
        const workspace = createTemporaryWorkspace();
        const objectFile = path.join(workspace, ".git", "objects", "ab", "cdef123");
        const lfsFile = path.join(workspace, ".git", "lfs", "objects", "ab", "cdef456");

        fs.mkdirSync(path.dirname(objectFile), { recursive: true });
        fs.mkdirSync(path.dirname(lfsFile), { recursive: true });
        fs.writeFileSync(objectFile, "OBJECT", "utf8");
        fs.writeFileSync(lfsFile, "LFS-OBJECT", "utf8");
        fs.linkSync(objectFile, path.join(workspace, "object-alias.txt"));
        fs.linkSync(lfsFile, path.join(workspace, "lfs-alias.txt"));

        const restrictions = scanWorkspaceRestrictions(workspace);

        expect(restrictions.hardLinkedPaths).toEqual([]);
    });
});

describe("findHardLinkedHomeCredentialPaths", () => {
    test("reports a hard-linked home credential file", async () => {
        const home = createTemporaryHome();
        const { findHardLinkedHomeCredentialPaths } = await loadScannerWithHomeDirectory(home);
        const privateKey = path.join(home, ".ssh", "id_rsa");

        fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
        fs.writeFileSync(privateKey, "KEY", "utf8");
        fs.linkSync(privateKey, path.join(home, "id_rsa-backup"));

        expect(findHardLinkedHomeCredentialPaths()).toContain(privateKey);
    });

    test("reports no hard links for ordinary home credential files", async () => {
        const home = createTemporaryHome();
        const { findHardLinkedHomeCredentialPaths } = await loadScannerWithHomeDirectory(home);

        fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
        fs.writeFileSync(path.join(home, ".ssh", "id_rsa"), "KEY", "utf8");

        expect(findHardLinkedHomeCredentialPaths()).toEqual([]);
    });
});
