import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import { SUCCESS_EXIT_CODE, TEST_CONFIG_DIRECTORY, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const probeHardLinks = (): boolean => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hardlink-probe-"));

    try {
        const target = path.join(root, "target.txt");
        const link = path.join(root, "link.txt");

        fs.writeFileSync(target, "content");
        fs.linkSync(target, link);

        return true;
    } catch {
        return false;
    } finally {
        fs.rmSync(root, { force: true, recursive: true });
    }
};

const SINGLE_HARD_LINK = 1;

const hardLinkTest = probeHardLinks() ? test : test.skip;

const windowsHardLinkTest = probeHardLinks() && process.platform === "win32" ? test : test.skip;

const TMPDIR_VOLUME = path.parse(os.tmpdir()).root.toLowerCase();

const HOME_VOLUME = path.parse(os.homedir()).root.toLowerCase();

const supportsHomeAliasTest = probeHardLinks() && process.platform === "win32" && TMPDIR_VOLUME === HOME_VOLUME;

const windowsHomeHardLinkTest = supportsHomeAliasTest ? test : test.skip;

const createTestRuntime = (workspace: string): MxcRuntime =>
    createMxcRuntime(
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

const createWorkspace = (
    withHardLink: boolean
): { alias: string; gitConfig: string; root: string; workspace: string } => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-hardlink-")));
    const workspace = path.join(root, "workspace");
    const gitConfig = path.join(workspace, ".git", "config");
    const alias = path.join(workspace, "config-alias.txt");

    fs.mkdirSync(path.join(workspace, ".git"), { recursive: true });
    fs.writeFileSync(gitConfig, "[core]", "utf8");

    if (withHardLink) {
        fs.linkSync(gitConfig, alias);
    }

    return {
        alias,
        gitConfig,
        root,
        workspace
    };
};

const cleanup = (runtime: MxcRuntime, root: string): void => {
    runtime.dispose();
    fs.rmSync(root, { force: true, recursive: true });
};

describe("MXC hard-linked workspace", () => {
    windowsHardLinkTest(
        "starts a shell and denies writes through a hard-link alias verified inside the workspace",
        () => {
            const { alias, gitConfig, root, workspace } = createWorkspace(true);
            const runtime = createTestRuntime(workspace);

            try {
                const result = runPrepared(runtime, createEvent(workspace, `echo changed> "${alias}"`));

                expect(fs.readFileSync(gitConfig, "utf8")).toBe("[core]");
                expect(fs.readFileSync(alias, "utf8")).toBe("[core]");
                expect(result.status).not.toBe(SUCCESS_EXIT_CODE);
            } finally {
                cleanup(runtime, root);
            }
        }
    );

    hardLinkTest("keeps protecting .git/config once the extra hard link is removed", () => {
        const { gitConfig, root, workspace } = createWorkspace(false);
        const runtime = createTestRuntime(workspace);

        try {
            const result = runPrepared(runtime, createEvent(workspace, `echo changed> "${gitConfig}"`));

            expect(result.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.readFileSync(gitConfig, "utf8")).toBe("[core]");
        } finally {
            cleanup(runtime, root);
        }
    });

    hardLinkTest("blocks creating a new hard link to a protected path from inside the sandbox", () => {
        const { gitConfig, root, workspace } = createWorkspace(false);
        const runtime = createTestRuntime(workspace);

        try {
            const alias = path.join(workspace, "config-new-alias.txt");
            const command =
                process.platform === "win32" ? `mklink /H "${alias}" "${gitConfig}"` : `ln "${gitConfig}" "${alias}"`;

            const result = runPrepared(runtime, createEvent(workspace, command));

            expect(result.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(alias)).toBe(false);
            expect(fs.statSync(gitConfig).nlink).toBe(SINGLE_HARD_LINK);
        } finally {
            cleanup(runtime, root);
        }
    });

    windowsHomeHardLinkTest("does not flag credentials whose hard links are outside writable paths", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-hardlink-")));
        const workspace = path.join(root, "workspace");
        const credential = path.join(workspace, "key.pem");

        fs.mkdirSync(workspace, { recursive: true });
        fs.writeFileSync(credential, "KEY", "utf8");

        const alias = path.join(
            fs.mkdtempSync(path.join(os.homedir(), "opencode-auto-approve-hardlink-")),
            "alias.pem"
        );

        fs.linkSync(credential, alias);

        const runtime = createTestRuntime(workspace);

        try {
            const refreshed = runtime.refresh();

            expect(refreshed.unresolvedHardLinks).toEqual([]);
            expect(refreshed.deniedPaths.map((value) => value.toLowerCase())).not.toContain(alias.toLowerCase());
        } finally {
            cleanup(runtime, root);
            fs.rmSync(path.dirname(alias), { force: true, recursive: true });
        }
    });
});
