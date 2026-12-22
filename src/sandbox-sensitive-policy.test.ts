import { describe, expect, test } from "vitest";
import { createEvent } from "./sandbox-test-helpers";
import { createMxcRuntime } from "./sandbox";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type } from "arktype";

const MXC_CONFIG_ENV = "OPENCODE_AUTO_APPROVE_MXC_CONFIG";
const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const jsonSchema = type("string.json.parse");
const mxcConfigSchema = type({
    filesystem: {
        deniedPaths: "string[]",
        readonlyPaths: "string[]"
    }
});

const normalized = (value: string): string => value.replaceAll("\\", "/").toLowerCase();

const expectPathIfPresent = (paths: readonly string[], target: string, alwaysInclude: boolean): void => {
    if (alwaysInclude || fs.existsSync(target)) {
        expect(paths).toContain(normalized(target));
    }
};

const expectDeniedPathsIfIncluded = (paths: readonly string[], targets: readonly string[]): void => {
    for (const target of targets) {
        const included =
            process.platform === "win32"
                ? fs.statSync(path.dirname(target), { throwIfNoEntry: false })?.isDirectory() === true
                : fs.existsSync(target);

        if (included) {
            expect(paths).toContain(normalized(target));
        }
    }
};

describe("MXC built-in sensitive policy", () => {
    supportedPlatform("refreshes workspace restrictions and includes fixed home credential paths", () => {
        const workspace = fs.realpathSync.native(
            fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-sensitive-"))
        );

        const runtime = createMxcRuntime(
            workspace,
            {
                autoApprove: false,
                network: "deny",
                onUnpermittedPath: "deny",
                readonlyPaths: [],
                readwritePaths: []
            },
            path.join(workspace, "config")
        );

        try {
            fs.writeFileSync(path.join(workspace, ".env"), "SECRET=1", "utf8");
            fs.writeFileSync(path.join(workspace, "opencode.json"), "{}", "utf8");
            fs.mkdirSync(path.join(workspace, "secrets"));
            fs.writeFileSync(path.join(workspace, "secrets", "token.txt"), "secret", "utf8");

            const event = createEvent(workspace, "echo hi");

            runtime.prepare(event);

            const configPath = event.env[MXC_CONFIG_ENV] ?? "";
            const config = mxcConfigSchema.assert(jsonSchema.assert(fs.readFileSync(configPath, "utf8")));
            const denied = config.filesystem.deniedPaths.map(normalized);
            const readonly = config.filesystem.readonlyPaths.map(normalized);

            expect(denied).toContain(normalized(path.join(workspace, "secrets")));

            const alwaysInclude = process.platform === "win32";

            expectDeniedPathsIfIncluded(denied, [
                path.join(os.homedir(), ".ssh"),
                path.join(os.homedir(), ".local", "share", "opencode", "auth.json"),
                path.join(os.homedir(), ".local", "share", "opencode", "opencode.db")
            ]);

            expectPathIfPresent(readonly, path.join(os.homedir(), ".npmrc"), alwaysInclude);

            expect(readonly).toEqual(
                expect.arrayContaining([
                    normalized(path.join(workspace, ".env")),
                    normalized(path.join(workspace, "opencode.json"))
                ])
            );
        } finally {
            runtime.dispose();
            fs.rmSync(workspace, { force: true, recursive: true });
        }
    });
});
