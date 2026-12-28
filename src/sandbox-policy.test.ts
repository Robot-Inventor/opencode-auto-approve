import { describe, expect, test } from "vitest";
import type { SandboxOptions } from "./options";
import { createPolicies } from "./sandbox-policy";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const linuxOnly = process.platform === "linux" ? test : test.skip;

const createOptions = (): SandboxOptions => ({
    autoApprove: false,
    network: "deny",
    onUnpermittedPath: "deny",
    readonlyPaths: [],
    readwritePaths: []
});

describe("createPolicies", () => {
    windowsOnly("keeps denied paths whose parent directory exists", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-policy-test-")));
        const existingParent = path.join(workspace, "existing");
        const allowedMissingLeaf = path.join(existingParent, "missing.txt");
        const missingParent = path.join(workspace, "missing", "secret.txt");
        const existingDirectory = path.join(existingParent, "secret");

        fs.mkdirSync(existingDirectory, { recursive: true });

        try {
            const policies = createPolicies(
                {
                    deniedPaths: [allowedMissingLeaf, missingParent, existingDirectory],
                    readonlyPaths: [],
                    readwritePaths: [],
                    unresolvedHardLinks: [],
                    writeProtectedPaths: []
                },
                createOptions()
            );

            expect(policies.deniedPaths).toEqual([allowedMissingLeaf, existingDirectory]);
        } finally {
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });

    linuxOnly("omits missing filesystem paths", () => {
        const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-policy-test-")));
        const existingDirectory = path.join(workspace, "existing");
        const missingPath = path.join(workspace, "missing");
        const existingReadonly = path.join(workspace, "readonly");

        fs.mkdirSync(existingDirectory);
        fs.mkdirSync(existingReadonly);

        try {
            const policies = createPolicies(
                {
                    deniedPaths: [missingPath, existingDirectory],
                    readonlyPaths: [missingPath, existingReadonly],
                    readwritePaths: [missingPath, existingDirectory],
                    unresolvedHardLinks: [],
                    writeProtectedPaths: []
                },
                createOptions()
            );

            expect(policies.deniedPaths).toEqual([existingDirectory]);
            expect(policies.readonlyPaths).toEqual([existingReadonly]);
            expect(policies.readwritePaths).toEqual([existingDirectory]);
        } finally {
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});
