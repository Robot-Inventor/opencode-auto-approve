import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import { SUCCESS_EXIT_CODE, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const isWindows = process.platform === "win32";

const readFileCommand = (filePath: string): string => (isWindows ? `type "${filePath}"` : `cat "${filePath}"`);

const deleteFileCommand = (filePath: string): string => (isWindows ? `del /q "${filePath}"` : `rm -f "${filePath}"`);

const renameCommand = (source: string, target: string): string =>
    isWindows ? `ren "${source}" "${target}"` : `mv "${source}" "${target}"`;

const removeDirectoryCommand = (directory: string, recursive = false): string => {
    if (isWindows) return recursive ? `rd /s /q "${directory}"` : `rd "${directory}"`;

    return recursive ? `rm -rf "${directory}"` : `rmdir "${directory}"`;
};

interface ConfigFixture {
    cleanup(): void;
    configDirectory: string;
    configFile: string;
    newFile: string;
    workspace: string;
    workspaceFile: string;
}

const createConfigFixture = (withConfig: boolean): ConfigFixture => {
    const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-")));
    const configDirectory = path.join(workspace, "config");
    const configFile = path.join(configDirectory, "config.json");
    const newFile = path.join(configDirectory, "new.txt");
    const workspaceFile = path.join(workspace, "allowed.txt");

    if (withConfig) {
        fs.mkdirSync(configDirectory);
        fs.writeFileSync(configFile, "sandbox-policy", "utf8");
    }

    return {
        cleanup: (): void => {
            fs.rmSync(workspace, { force: true, recursive: true });
        },
        configDirectory,
        configFile,
        newFile,
        workspace,
        workspaceFile
    };
};

const createProtectedRuntime = (fixture: ConfigFixture): MxcRuntime =>
    createMxcRuntime(
        fixture.workspace,
        {
            autoApprove: false,
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: [path.relative(fixture.workspace, fixture.configDirectory)]
        },
        fixture.configDirectory
    );

describe("MXC sandbox config protection", () => {
    supportedPlatform("denies writes to the sandbox config directory while allowing reads", () => {
        const fixture = createConfigFixture(true);
        const runtime = createProtectedRuntime(fixture);

        try {
            const allowed = runPrepared(runtime, createEvent(fixture.workspace, `echo ok> "${fixture.workspaceFile}"`));
            const read = runPrepared(runtime, createEvent(fixture.workspace, readFileCommand(fixture.configFile)));
            const write = runPrepared(runtime, createEvent(fixture.workspace, `echo changed> "${fixture.configFile}"`));
            const create = runPrepared(runtime, createEvent(fixture.workspace, `echo new> "${fixture.newFile}"`));

            expect(allowed.status).toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(fixture.workspaceFile)).toBe(true);
            expect(read.status).toBe(SUCCESS_EXIT_CODE);
            expect(read.stdout).toContain("sandbox-policy");
            expect(write.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(create.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.readFileSync(fixture.configFile, "utf8")).toBe("sandbox-policy");
            expect(fs.existsSync(fixture.newFile)).toBe(false);
        } finally {
            runtime.dispose();
            fixture.cleanup();
        }
    });

    supportedPlatform("blocks deletion and renaming in the sandbox config directory", () => {
        const fixture = createConfigFixture(true);
        const runtime = createProtectedRuntime(fixture);

        try {
            runPrepared(runtime, createEvent(fixture.workspace, deleteFileCommand(fixture.configFile)));
            const renameFile = runPrepared(
                runtime,
                createEvent(fixture.workspace, renameCommand(fixture.configFile, "renamed.json"))
            );

            const renameDirectory = runPrepared(
                runtime,
                createEvent(fixture.workspace, renameCommand(fixture.configDirectory, "moved"))
            );

            const removeDirectory = runPrepared(
                runtime,
                createEvent(fixture.workspace, removeDirectoryCommand(fixture.configDirectory, true))
            );

            expect(fs.readFileSync(fixture.configFile, "utf8")).toBe("sandbox-policy");
            expect(renameFile.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(renameDirectory.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(removeDirectory.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(path.join(fixture.configDirectory, "renamed.json"))).toBe(false);
            expect(fs.existsSync(path.join(fixture.workspace, "moved"))).toBe(false);
        } finally {
            runtime.dispose();
            fixture.cleanup();
        }
    });

    supportedPlatform("protects a sandbox config directory that does not exist at setup", () => {
        const fixture = createConfigFixture(false);
        const runtime = createProtectedRuntime(fixture);

        try {
            const allowed = runPrepared(runtime, createEvent(fixture.workspace, `echo ok> "${fixture.workspaceFile}"`));
            const write = runPrepared(runtime, createEvent(fixture.workspace, `echo changed> "${fixture.configFile}"`));
            const remove = runPrepared(
                runtime,
                createEvent(fixture.workspace, removeDirectoryCommand(fixture.configDirectory))
            );

            expect(allowed.status).toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(fixture.workspaceFile)).toBe(true);
            expect(write.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(fixture.configFile)).toBe(false);
            expect(remove.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(fixture.configDirectory)).toBe(true);
            expect(fs.readdirSync(fixture.configDirectory)).toEqual([]);
        } finally {
            runtime.dispose();
            fixture.cleanup();
        }
    });
});
