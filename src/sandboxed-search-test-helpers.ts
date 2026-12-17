import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { HostProcessResult } from "./host-process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerSandboxedSearch } from "./sandboxed-search";

const GREP_TOOL = "grep";
const GLOB_TOOL = "glob";
const ABSOLUTE_OFFSET_KEY = "absolute_offset";
const LINE_NUMBER_KEY = "line_number";

const createGrepMatchLine = (filePath: string, text: string): string =>
    JSON.stringify({
        data: {
            [ABSOLUTE_OFFSET_KEY]: 0,
            [LINE_NUMBER_KEY]: 1,
            lines: {
                text: `${text}\n`
            },
            path: {
                text: filePath
            },
            submatches: [
                {
                    end: text.length,
                    match: {
                        text
                    },
                    start: 0
                }
            ]
        },
        type: "match"
    });

const createSuccessResult = (): HostProcessResult => ({
    cancelled: false,
    exitCode: 0,
    exitSignal: null,
    stderr: "",
    stoppedEarly: false,
    timedOut: false
});

interface SearchToolContext {
    agent: string;
    id: string;
    messageID: string;
    progress: () => Promise<void>;
    sessionID: string;
    signal: AbortSignal;
}

interface SearchToolResult {
    content?: string;
    metadata?: Record<string, unknown>;
    output?: unknown;
}

interface SearchTool {
    execute: (input: unknown, context: SearchToolContext) => Promise<SearchToolResult>;
}

interface Fixture {
    cleanup(): void;
    root: string;
    workspace: string;
}

interface SearchHarness {
    context: () => SearchToolContext;
    permissions: unknown[];
    runtime: MxcRuntime;
    tool: (name: string) => SearchTool;
    workspace: string;
}

const createFixture = (files: Record<string, string> = {}): Fixture => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sandboxed-search-test-")));
    const workspace = path.join(root, "workspace");

    fs.mkdirSync(workspace);

    for (const [relativePath, content] of Object.entries(files)) {
        const file = path.join(workspace, relativePath);

        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content, "utf8");
    }

    return {
        cleanup: (): void => {
            fs.rmSync(root, { force: true, recursive: true });
        },
        root,
        workspace
    };
};

const withSearch = async (
    files: Record<string, string>,
    body: (harness: SearchHarness) => Promise<void>
): Promise<void> => {
    const fixture = createFixture(files);
    const runtime = createMxcRuntime(
        fixture.workspace,
        {
            autoApprove: false,
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        },
        path.join(fixture.root, "config")
    );

    const tools = new Map<string, SearchTool>([
        [
            GREP_TOOL,
            {
                execute: (): Promise<SearchToolResult> => Promise.reject(new Error("original grep executed"))
            }
        ],
        [
            GLOB_TOOL,
            {
                execute: (): Promise<SearchToolResult> => Promise.reject(new Error("original glob executed"))
            }
        ]
    ]);

    const permissions: unknown[] = [];
    const ctx = {
        location: {
            directory: fixture.workspace,
            project: {
                directory: fixture.workspace
            }
        },
        permission: {
            assert: (input: unknown): Promise<void> => {
                permissions.push(input);

                return Promise.resolve();
            }
        },
        tool: {
            transform: (
                callback: (editor: { update(id: string, update: (tool: SearchTool) => void): void }) => void
            ): Promise<{ dispose(): Promise<void> }> => {
                callback({
                    update: (id: string, update: (tool: SearchTool) => void): void => {
                        const tool = tools.get(id);

                        if (typeof tool !== "undefined") {
                            update(tool);
                        }
                    }
                });

                return Promise.resolve({
                    dispose: (): Promise<void> => Promise.resolve()
                });
            }
        }
    } as const;

    const registration = await registerSandboxedSearch(ctx as unknown as Context, runtime);

    try {
        await body({
            context: (): SearchToolContext => ({
                agent: "build",
                id: "call_test",
                messageID: "msg_test",
                progress: (): Promise<void> => Promise.resolve(),
                sessionID: "ses_test",
                signal: new AbortController().signal
            }),
            permissions,
            runtime,
            tool: (name: string): SearchTool => {
                const tool = tools.get(name);

                if (typeof tool === "undefined") throw new Error(`missing tool ${name}`);

                return tool;
            },
            workspace: fixture.workspace
        });
    } finally {
        await registration.dispose();
        runtime.dispose();
        fixture.cleanup();
    }
};

export { createGrepMatchLine, createSuccessResult, withSearch };
