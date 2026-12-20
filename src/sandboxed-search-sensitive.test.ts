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

const OPENCODE_DATA_DIRECTORY = path.join(os.homedir(), ".local", "share", "opencode");
const OPENCODE_BLOCKED_PATHS = [
    path.join(OPENCODE_DATA_DIRECTORY, "auth.json"),
    path.join(OPENCODE_DATA_DIRECTORY, "opencode.db"),
    path.join(OPENCODE_DATA_DIRECTORY, "opencode.db-wal")
] as const;

const CLI_BLOCKED_PATHS = [
    path.join(os.homedir(), ".gemini", "oauth_creds.json"),
    path.join(os.homedir(), ".gemini", "gemini-credentials.json"),
    path.join(os.homedir(), ".copilot", "config.json"),
    path.join(os.homedir(), ".copilot", "mcp-oauth-config", "example.tokens.json"),
    path.join(os.homedir(), ".config", "github-copilot", "hosts.json")
] as const;

describe("sandboxed search Gemini CLI and Copilot CLI credential protection", () => {
    supportedPlatform("rejects and hides Gemini CLI and Copilot CLI credential paths", async () => {
        await withSearch({ "visible.ts": "needle\n" }, async ({ context, runtime, tool }) => {
            await Promise.all(
                CLI_BLOCKED_PATHS.flatMap((target) => [
                    expect(tool(GREP_TOOL).execute({ path: target, pattern: "needle" }, context())).rejects.toThrow(
                        "Blocked by sandbox"
                    ),
                    expect(tool(GLOB_TOOL).execute({ path: target, pattern: "*" }, context())).rejects.toThrow(
                        "Blocked by sandbox"
                    )
                ])
            );

            runtime.run = (input): Promise<HostProcessResult> => {
                for (const target of CLI_BLOCKED_PATHS) {
                    input.onStdoutLine?.(createGrepMatchLine(target, "needle"));
                }

                return Promise.resolve(createSuccessResult());
            };

            const result = await tool(GREP_TOOL).execute({ pattern: "needle" }, context());

            for (const target of CLI_BLOCKED_PATHS) {
                expect(result.content).not.toContain(target);
            }
        });
    });
});

describe("sandboxed search OpenCode credential protection", () => {
    supportedPlatform("rejects and hides OpenCode credential database paths", async () => {
        await withSearch({ "visible.ts": "needle\n" }, async ({ context, runtime, tool }) => {
            await Promise.all(
                OPENCODE_BLOCKED_PATHS.flatMap((target) => [
                    expect(tool(GREP_TOOL).execute({ path: target, pattern: "needle" }, context())).rejects.toThrow(
                        "Blocked by sandbox"
                    ),
                    expect(tool(GLOB_TOOL).execute({ path: target, pattern: "*" }, context())).rejects.toThrow(
                        "Blocked by sandbox"
                    )
                ])
            );

            const allowed = path.join(OPENCODE_DATA_DIRECTORY, "notes.txt");

            runtime.run = (input): Promise<HostProcessResult> => {
                for (const target of OPENCODE_BLOCKED_PATHS) {
                    input.onStdoutLine?.(createGrepMatchLine(target, "needle"));
                }

                input.onStdoutLine?.(createGrepMatchLine(allowed, "needle"));

                return Promise.resolve(createSuccessResult());
            };

            const result = await tool(GREP_TOOL).execute({ pattern: "needle" }, context());

            for (const target of OPENCODE_BLOCKED_PATHS) {
                expect(result.content).not.toContain(target);
            }

            expect(result.content).toContain(path.join("opencode", "notes.txt"));
        });
    });
});
