import type * as sensitivePaths from "./sensitive-paths";
import { afterEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EMPTY_RESTRICTIONS = {
    deniedPaths: [],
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
});
