import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import { SUCCESS_EXIT_CODE, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const windowsOnly = process.platform === "win32" ? test : test.skip;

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
    windowsOnly("denies writes to the sandbox config directory while allowing reads", () => {
        const fixture = createConfigFixture(true);
        const runtime = createProtectedRuntime(fixture);

        try {
            const allowed = runPrepared(runtime, createEvent(fixture.workspace, `echo ok> "${fixture.workspaceFile}"`));
            const read = runPrepared(runtime, createEvent(fixture.workspace, `type "${fixture.configFile}"`));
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

    windowsOnly("blocks deletion and renaming in the sandbox config directory", () => {
        const fixture = createConfigFixture(true);
        const runtime = createProtectedRuntime(fixture);

        try {
            runPrepared(runtime, createEvent(fixture.workspace, `del /q "${fixture.configFile}"`));
            const renameFile = runPrepared(
                runtime,
                createEvent(fixture.workspace, `ren "${fixture.configFile}" "renamed.json"`)
            );

            const renameDirectory = runPrepared(
                runtime,
                createEvent(fixture.workspace, `ren "${fixture.configDirectory}" "moved"`)
            );

            const removeDirectory = runPrepared(
                runtime,
                createEvent(fixture.workspace, `rd /s /q "${fixture.configDirectory}"`)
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

    windowsOnly("protects a sandbox config directory that does not exist at setup", () => {
        const fixture = createConfigFixture(false);
        const runtime = createProtectedRuntime(fixture);

        try {
            const allowed = runPrepared(runtime, createEvent(fixture.workspace, `echo ok> "${fixture.workspaceFile}"`));
            const write = runPrepared(runtime, createEvent(fixture.workspace, `echo changed> "${fixture.configFile}"`));
            const remove = runPrepared(runtime, createEvent(fixture.workspace, `rd "${fixture.configDirectory}"`));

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
