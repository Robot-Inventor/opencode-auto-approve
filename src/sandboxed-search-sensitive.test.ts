import { canCreateDirectoryLink, createDirectoryLink } from "./symlink-test-helpers";
import { createGrepMatchLine, createSuccessResult, withSearch } from "./sandboxed-search-test-helpers";
import { describe, expect, test } from "vitest";
import type { HostProcessResult } from "./host-process";
import os from "node:os";
import path from "node:path";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const GREP_TOOL = "grep";
const GLOB_TOOL = "glob";
const EXPECTED_MATCH_COUNT = 2;
const BLOCKED_FILES = [
    ".env",
    ".env.local",
    ".env.example",
    "secrets/hidden.txt",
    "Secrets/hidden.txt",
    "certs/key.pem",
    "certs/key.pem/notes.txt",
    "visible.ts"
] as const;

const symlinkTest = canCreateDirectoryLink ? test : test.skip;

describe("sandboxed search built-in restrictions", () => {
    supportedPlatform("rejects blocked search targets and excludes blocked grep matches", async () => {
        await withSearch({ ".env": "needle\n" }, async ({ context, runtime, tool, workspace }) => {
            await expect(tool(GREP_TOOL).execute({ path: ".env", pattern: "needle" }, context())).rejects.toThrow(
                "Blocked by sandbox"
            );

            await expect(
                tool(GREP_TOOL).execute({ path: path.join(os.homedir(), ".env"), pattern: "needle" }, context())
            ).rejects.toThrow("Blocked by sandbox");

            runtime.run = (input): Promise<HostProcessResult> => {
                for (const file of BLOCKED_FILES) {
                    input.onStdoutLine?.(createGrepMatchLine(path.join(workspace, file), "needle"));
                }

                return Promise.resolve(createSuccessResult());
            };

            const result = await tool(GREP_TOOL).execute({ pattern: "needle" }, context());

            expect(result.content).toContain("visible.ts");
            expect(result.content).toContain(".env.example");
            expect(result.content).not.toContain(`${path.resolve(workspace, ".env")}:`);
            expect(result.content).not.toContain(".env.local");
            expect(result.content).not.toContain("hidden.txt");
            expect(result.content).not.toContain("key.pem");
            expect(result.output).toHaveLength(EXPECTED_MATCH_COUNT);
        });
    });

    supportedPlatform("rejects blocked search targets and excludes blocked glob entries", async () => {
        await withSearch({ ".env": "needle\n" }, async ({ context, runtime, tool }) => {
            await expect(tool(GLOB_TOOL).execute({ path: ".env", pattern: "*" }, context())).rejects.toThrow(
                "Blocked by sandbox"
            );

            runtime.run = (input): Promise<HostProcessResult> => {
                for (const file of BLOCKED_FILES) {
                    input.onStdoutLine?.(file);
                }

                return Promise.resolve(createSuccessResult());
            };

            const result = await tool(GLOB_TOOL).execute({ hidden: true, pattern: "**/*" }, context());

            expect(result.output).toEqual([
                {
                    path: ".env.example",
                    type: "file"
                },
                {
                    path: "visible.ts",
                    type: "file"
                }
            ]);
        });
    });

    symlinkTest("filters grep and glob results whose resolved path is blocked", async () => {
        await withSearch({ "visible.ts": "needle\n" }, async ({ context, permissions, runtime, tool, workspace }) => {
            const homeLink = path.join(workspace, "home-link");

            createDirectoryLink(os.homedir(), homeLink);

            runtime.run = (input): Promise<HostProcessResult> => {
                if (input.args.includes("--json")) {
                    input.onStdoutLine?.(createGrepMatchLine(path.join(workspace, "home-link", ".netrc"), "needle"));
                } else {
                    input.onStdoutLine?.(path.join("home-link", ".netrc"));
                }

                return Promise.resolve(createSuccessResult());
            };

            const grepResult = await tool(GREP_TOOL).execute({ path: "home-link", pattern: "needle" }, context());

            expect(grepResult.output).toEqual([]);
            expect(grepResult.content).not.toContain("needle");
            expect(permissions).toEqual(
                expect.arrayContaining([expect.objectContaining({ action: "external_directory" })])
            );

            const globResult = await tool(GLOB_TOOL).execute({ hidden: true, pattern: "**/*" }, context());

            expect(globResult.output).toEqual([]);
            expect(globResult.content).not.toContain(".netrc");
        });
    });
});
