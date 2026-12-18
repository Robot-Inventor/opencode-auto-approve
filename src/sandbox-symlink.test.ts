import { SUCCESS_EXIT_CODE, TEST_CONFIG_DIRECTORY, createEvent, runPrepared } from "./sandbox-test-helpers";
import { canCreateDirectoryLink, createDirectoryLink } from "./symlink-test-helpers";
import { describe, expect, test } from "vitest";
import { createMxcRuntime } from "./sandbox";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const linuxSymlinkTest = process.platform === "linux" && canCreateDirectoryLink ? test : test.skip;

describe("MXC symlinked workspace", () => {
    linuxSymlinkTest("runs commands in a workspace named through a symlink", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), "opencode-auto-approve-link-")));
        const workspace = path.join(root, "workspace");
        const link = path.join(root, "link");
        const target = path.join(workspace, "symlink.txt");

        fs.mkdirSync(workspace);
        createDirectoryLink(workspace, link);

        const runtime = createMxcRuntime(
            link,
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
            const result = runPrepared(runtime, createEvent(link, `echo symlink-ok> "${target}"`));

            expect(result.status).toBe(SUCCESS_EXIT_CODE);
            expect(fs.readFileSync(target, "utf8")).toContain("symlink-ok");
        } finally {
            runtime.dispose();
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});
