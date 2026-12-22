import { SUCCESS_EXIT_CODE, TEST_CONFIG_DIRECTORY, createEvent, runPrepared } from "./sandbox-test-helpers";
import { describe, expect, test } from "vitest";
import { createMxcRuntime } from "./sandbox";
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

const createWorkspace = (withHardLink: boolean): { gitConfig: string; root: string; workspace: string } => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-hardlink-")));
    const workspace = path.join(root, "workspace");
    const gitConfig = path.join(workspace, ".git", "config");

    fs.mkdirSync(path.join(workspace, ".git"), { recursive: true });
    fs.writeFileSync(gitConfig, "[core]", "utf8");

    if (withHardLink) {
        fs.linkSync(gitConfig, path.join(workspace, "config-alias.txt"));
    }

    return {
        gitConfig,
        root,
        workspace
    };
};

describe("MXC hard-linked workspace", () => {
    hardLinkTest("refuses to start a shell when a protected file has an extra hard link", () => {
        const { root, workspace } = createWorkspace(true);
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

        try {
            const launch = (): unknown => runPrepared(runtime, createEvent(workspace, "echo hi"));

            expect(launch).toThrow(/hard link/u);
        } finally {
            runtime.dispose();
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    hardLinkTest("keeps protecting .git/config once the extra hard link is removed", () => {
        const { gitConfig, root, workspace } = createWorkspace(false);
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

        try {
            const result = runPrepared(runtime, createEvent(workspace, `echo changed> "${gitConfig}"`));

            expect(result.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.readFileSync(gitConfig, "utf8")).toBe("[core]");
        } finally {
            runtime.dispose();
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    hardLinkTest("blocks creating a new hard link to a protected path from inside the sandbox", () => {
        const { gitConfig, root, workspace } = createWorkspace(false);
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

        try {
            const alias = path.join(workspace, "config-new-alias.txt");
            const command =
                process.platform === "win32" ? `mklink /H "${alias}" "${gitConfig}"` : `ln "${gitConfig}" "${alias}"`;

            const result = runPrepared(runtime, createEvent(workspace, command));

            expect(result.status).not.toBe(SUCCESS_EXIT_CODE);
            expect(fs.existsSync(alias)).toBe(false);
            expect(fs.statSync(gitConfig).nlink).toBe(SINGLE_HARD_LINK);
        } finally {
            runtime.dispose();
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});
