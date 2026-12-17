import { describe, expect, test } from "vitest";
import { createPolicies } from "./sandbox-policy";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("createPolicies", () => {
    test("keeps denied paths whose parent directory exists", () => {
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
                    writeProtectedPaths: []
                },
                {
                    autoApprove: false,
                    network: "deny",
                    onUnpermittedPath: "deny",
                    readonlyPaths: [],
                    readwritePaths: []
                }
            );

            expect(policies.deniedPaths).toEqual([allowedMissingLeaf, existingDirectory]);
        } finally {
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});
