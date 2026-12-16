import { describe, expect, test } from "vitest";
import type { HostProcessResult } from "./host-process.js";
import fs from "node:fs";
import path from "node:path";
import { withSearch } from "./sandboxed-search-test-helpers.js";

const windowsOnly = process.platform === "win32" ? test : test.skip;
const GREP_TOOL = "grep";
const GLOB_TOOL = "glob";
const SINGLE_RESULT_LIMIT = 1;
const ABSOLUTE_OFFSET_KEY = "absolute_offset";
const LINE_NUMBER_KEY = "line_number";
const MATCH_LINE_JSON = JSON.stringify({
    data: {
        [ABSOLUTE_OFFSET_KEY]: 0,
        [LINE_NUMBER_KEY]: 1,
        lines: {
            text: "needle\n"
        },
        path: {
            text: "a.ts"
        },
        submatches: [
            {
                end: 6,
                match: {
                    text: "needle"
                },
                start: 0
            }
        ]
    },
    type: "match"
});

describe("sandboxed grep", () => {
    windowsOnly("runs ripgrep with hidden files and excludes .git", async () => {
        await withSearch(
            {
                ".git/config.ts": "needle\n",
                ".hidden.ts": "needle\n",
                "visible.ts": "needle\nsecond needle\n"
            },
            async ({ context, permissions, tool, workspace }) => {
                const result = await tool(GREP_TOOL).execute({ pattern: "needle" }, context());

                expect(permissions).toEqual([
                    expect.objectContaining({
                        action: "grep",
                        resources: ["needle"]
                    })
                ]);

                expect(result.metadata).toEqual({ matches: 3, truncated: false });
                expect(result.content).toContain("Found 3 matches");
                expect(result.content).toContain(path.resolve(workspace, "visible.ts"));
                expect(result.content).toContain("needle");
                expect(result.output).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            entry: {
                                path: "visible.ts",
                                type: "file"
                            },
                            line: 1
                        }),
                        expect.objectContaining({
                            entry: {
                                path: ".hidden.ts",
                                type: "file"
                            },
                            line: 1
                        })
                    ])
                );

                expect(JSON.stringify(result.output)).not.toContain(".git");

                const file = await tool(GREP_TOOL).execute({ path: "visible.ts", pattern: "needle" }, context());

                expect(file.metadata).toEqual({ matches: 2, truncated: false });
                expect(file.output).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            entry: {
                                path: "visible.ts",
                                type: "file"
                            }
                        })
                    ])
                );
            }
        );
    });

    windowsOnly("bounds results and reports truncation", async () => {
        await withSearch({ "a.txt": "needle\n", "b.txt": "needle\n" }, async ({ context, tool }) => {
            const result = await tool(GREP_TOOL).execute({ limit: SINGLE_RESULT_LIMIT, pattern: "needle" }, context());

            expect(result.metadata).toEqual({ matches: SINGLE_RESULT_LIMIT, truncated: true });
            expect(result.content).toContain("Results are truncated: showing first 1 results");
            expect(result.output).toHaveLength(SINGLE_RESULT_LIMIT);
        });
    });

    windowsOnly("reports regex and glob errors and rejects NUL paths", async () => {
        await withSearch({ "a.ts": "needle\n" }, async ({ context, tool }) => {
            await expect(tool(GREP_TOOL).execute({ pattern: "[" }, context())).rejects.toThrow(
                "Invalid regex pattern:"
            );

            await expect(tool(GREP_TOOL).execute({ include: "[", pattern: "needle" }, context())).rejects.toThrow(
                "Invalid glob in include"
            );

            await expect(tool(GREP_TOOL).execute({ path: "bad\0path", pattern: "needle" }, context())).rejects.toThrow(
                "Invalid path: NUL bytes are not allowed."
            );

            await expect(tool(GREP_TOOL).execute({ path: "missing", pattern: "needle" }, context())).rejects.toThrow(
                "Unable to access search path: missing"
            );
        });
    });
});

describe("sandboxed glob", () => {
    windowsOnly("runs ripgrep and applies hidden and path rules", async () => {
        await withSearch(
            {
                ".git/config.ts": "export const git = 1;\n",
                ".hidden.ts": "export const hidden = 1;\n",
                "note.md": "# note\n",
                "src/a.ts": "export const a = 1;\n"
            },
            async ({ context, permissions, tool }) => {
                const visible = await tool(GLOB_TOOL).execute({ pattern: "**/*.ts" }, context());

                expect(permissions).toEqual([
                    expect.objectContaining({
                        action: "glob",
                        resources: ["**/*.ts"]
                    })
                ]);

                expect(visible.metadata).toEqual({ count: 1, truncated: false });
                expect(visible.output).toEqual([
                    {
                        path: path.join("src", "a.ts"),
                        type: "file"
                    }
                ]);

                const hidden = await tool(GLOB_TOOL).execute({ hidden: true, pattern: "**/*.ts" }, context());

                expect(hidden.output).toEqual(
                    expect.arrayContaining([
                        {
                            path: path.join("src", "a.ts"),
                            type: "file"
                        },
                        {
                            path: ".hidden.ts",
                            type: "file"
                        }
                    ])
                );

                expect(JSON.stringify(hidden.output)).not.toContain(".git");
                await expect(tool(GLOB_TOOL).execute({ path: "missing", pattern: "*" }, context())).rejects.toThrow(
                    "Search path does not exist: missing"
                );

                await expect(tool(GLOB_TOOL).execute({ path: "note.md", pattern: "*" }, context())).rejects.toThrow(
                    "Search path is not a directory: note.md"
                );
            }
        );
    });

    windowsOnly("bounds results, reports truncation, and handles invalid globs", async () => {
        await withSearch({ "a.txt": "a\n", "b.txt": "b\n" }, async ({ context, tool }) => {
            const result = await tool(GLOB_TOOL).execute({ limit: SINGLE_RESULT_LIMIT, pattern: "*.txt" }, context());

            expect(result.metadata).toEqual({ count: SINGLE_RESULT_LIMIT, truncated: true });
            expect(result.content).toContain("Results are truncated: showing first 1 results");
            expect(result.output).toHaveLength(SINGLE_RESULT_LIMIT);

            await expect(tool(GLOB_TOOL).execute({ pattern: "[" }, context())).rejects.toThrow(
                "Invalid glob in pattern"
            );
        });
    });
});

describe("sandboxed search enforcement", () => {
    windowsOnly("fails when the sandbox process exits with an error on stdout", async () => {
        await withSearch({ "a.ts": "needle\n" }, async ({ context, runtime, tool }) => {
            runtime.run = (): Promise<HostProcessResult> =>
                Promise.resolve({
                    cancelled: false,
                    exitCode: 1,
                    exitSignal: null,
                    stderr: '{"error":"sandbox failed"}',
                    stoppedEarly: false,
                    timedOut: false
                });

            await expect(tool(GREP_TOOL).execute({ pattern: "needle" }, context())).rejects.toThrow("sandbox failed");
        });
    });

    windowsOnly("fails when sandbox writes output then exits with an error", async () => {
        await withSearch({ "a.ts": "needle\n" }, async ({ context, runtime, tool }) => {
            runtime.run = (input): Promise<HostProcessResult> => {
                input.onStdoutLine?.(MATCH_LINE_JSON);

                return Promise.resolve({
                    cancelled: false,
                    exitCode: 2,
                    exitSignal: null,
                    stderr: "sandbox failed after output",
                    stoppedEarly: false,
                    timedOut: false
                });
            };

            await expect(tool(GREP_TOOL).execute({ pattern: "needle" }, context())).rejects.toThrow(
                "sandbox failed after output"
            );
        });
    });

    windowsOnly("fails when sandbox writes output then exits silently with code 2", async () => {
        await withSearch({ "a.ts": "needle\n" }, async ({ context, runtime, tool }) => {
            runtime.run = (input): Promise<HostProcessResult> => {
                input.onStdoutLine?.(MATCH_LINE_JSON);

                return Promise.resolve({
                    cancelled: false,
                    exitCode: 2,
                    exitSignal: null,
                    stderr: "",
                    stoppedEarly: false,
                    timedOut: false
                });
            };

            await expect(tool(GREP_TOOL).execute({ pattern: "needle" }, context())).rejects.toThrow(
                "ripgrep failed with code 2"
            );
        });
    });

    windowsOnly("does not expose denied paths through the sandbox", async () => {
        await withSearch({ "visible.ts": "needle\n" }, async ({ context, permissions, runtime, tool }) => {
            const [deniedDirectory] = runtime.pathPolicy.deniedPaths;

            if (typeof deniedDirectory === "undefined") throw new Error("runtime directory was not denied");

            fs.writeFileSync(path.join(deniedDirectory, "secret.txt"), "sandbox-secret-needle\n", "utf8");

            const outcome = await tool(GREP_TOOL)
                .execute({ path: deniedDirectory, pattern: "sandbox-secret-needle" }, context())
                .then(
                    (result) => ({ ok: true as const, result }),
                    (error: unknown) => ({ error, ok: false as const })
                );

            expect(permissions).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ action: "external_directory" }),
                    expect.objectContaining({ action: "grep" })
                ])
            );

            if (outcome.ok) {
                expect(outcome.result.content ?? "").not.toContain("sandbox-secret-needle");
                expect(outcome.result.output).toEqual([]);
            } else {
                expect(outcome.error).toBeInstanceOf(Error);

                if (outcome.error instanceof Error) {
                    expect(outcome.error.message).toContain("Unable to access search path:");
                }
            }
        });
    });
});
