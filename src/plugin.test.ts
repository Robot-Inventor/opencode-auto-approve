import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { createEvent, createReviewBody, createSessionMessages } from "./auto-approve-test-helpers";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import { createJsonResponse } from "./fetch-test-helpers";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";
import plugin from "./index";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const originalXdgConfigHome = process.env["XDG_CONFIG_HOME"];
const originalApiKey = process.env["TYPESAFE_API_KEY"];
const testXdgConfigHome = path.join(os.tmpdir(), `opencode-auto-approve-plugin-config-${String(process.pid)}`);
const configDirectory = path.join(testXdgConfigHome, "opencode-auto-approve");
const configPath = path.join(configDirectory, "config.json");
const BELOW_RISK_THRESHOLD = 0.7;
const SINGLE_FETCH = 1;

process.env["XDG_CONFIG_HOME"] = testXdgConfigHome;

afterEach(() => {
    fs.rmSync(configDirectory, { force: true, recursive: true });
    vi.unstubAllGlobals();

    if (typeof originalApiKey === "undefined") {
        delete process.env["TYPESAFE_API_KEY"];
    } else {
        process.env["TYPESAFE_API_KEY"] = originalApiKey;
    }
});

afterAll(() => {
    if (typeof originalXdgConfigHome === "undefined") {
        delete process.env["XDG_CONFIG_HOME"];
    } else {
        process.env["XDG_CONFIG_HOME"] = originalXdgConfigHome;
    }
});

describe("plugin lifecycle", () => {
    supportedPlatform("disposes the shell hook and tool registration on cleanup", async () => {
        let hookDisposed = false;
        let permissionDisposed = false;
        let toolDisposed = false;
        let toolAdded = false;
        let toolHookDisposed = false;
        const updatedTools: string[] = [];
        const shellTool: { description: string } = {
            description: "Original shell description"
        };

        const noop = (): Promise<void> => Promise.resolve();

        const ctx = {
            location: {
                directory: process.cwd()
            },
            options: {},
            permission: {
                assert: noop,
                hook: (): Promise<{ dispose(): Promise<void> }> =>
                    Promise.resolve({
                        dispose: (): Promise<void> => {
                            permissionDisposed = true;

                            return Promise.resolve();
                        }
                    })
            },
            shell: {
                hook: (): Promise<{ dispose(): Promise<void> }> =>
                    Promise.resolve({
                        dispose: (): Promise<void> => {
                            hookDisposed = true;

                            return Promise.resolve();
                        }
                    })
            },
            tool: {
                hook: (): Promise<{ dispose(): Promise<void> }> =>
                    Promise.resolve({
                        dispose: (): Promise<void> => {
                            toolHookDisposed = true;

                            return Promise.resolve();
                        }
                    }),
                transform: (
                    callback: (editor: {
                        add(tool: unknown): void;
                        update(id: string, update: (tool: unknown) => void): void;
                    }) => void
                ): Promise<{ dispose(): Promise<void> }> => {
                    callback({
                        add: (): void => {
                            toolAdded = true;
                        },
                        update: (id: string, update: (tool: { description: string }) => void): void => {
                            updatedTools.push(id);

                            if (id === "shell") {
                                update(shellTool);
                            }
                        }
                    });

                    return Promise.resolve({
                        dispose: (): Promise<void> => {
                            toolDisposed = true;

                            return Promise.resolve();
                        }
                    });
                }
            }
        } as const;

        const cleanup = await plugin.setup(ctx as unknown as Context);

        expect(typeof cleanup).toBe("function");

        if (cleanup) {
            await cleanup();
        }

        expect(toolAdded).toBe(true);
        expect(updatedTools).toEqual(expect.arrayContaining(["grep", "glob", "shell"]));
        expect(shellTool.description).toBe(
            `Original shell description\n\nThis tool runs inside the ${platform.displayName} sandbox. Always try this tool first for shell commands. If the sandbox blocks a command, use shell_unsandboxed instead; it runs directly on the host and requires user approval.`
        );

        expect(hookDisposed).toBe(true);
        expect(permissionDisposed).toBe(true);
        expect(toolDisposed).toBe(true);
        expect(toolHookDisposed).toBe(true);
    });
});

type EvaluateCallback = (event: PermissionEvaluation) => Promise<void> | void;

const runAutoApprovePermission = async (
    autoApprove: unknown
): Promise<{ event: PermissionEvaluation; fetchCalls: number }> => {
    fs.mkdirSync(configDirectory, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify({ autoApprove }), "utf8");
    process.env["TYPESAFE_API_KEY"] = "test-key";

    let fetchCalls = 0;
    const evaluateCallbacks: EvaluateCallback[] = [];
    const noop = (): Promise<void> => Promise.resolve();

    vi.stubGlobal("fetch", () => {
        fetchCalls += SINGLE_FETCH;

        return Promise.resolve(createJsonResponse(createReviewBody({ riskLow: BELOW_RISK_THRESHOLD })));
    });

    const ctx = {
        location: {
            directory: process.cwd()
        },
        options: {},
        permission: {
            assert: noop,
            hook: (name: string, callback: EvaluateCallback): Promise<{ dispose(): Promise<void> }> => {
                if (name === "evaluate") {
                    evaluateCallbacks.push(callback);
                }

                return Promise.resolve({
                    dispose: noop
                });
            }
        },
        session: {
            context: (): Promise<unknown[]> => Promise.resolve(createSessionMessages()),
            get: ({ sessionID }: { sessionID: string }) => Promise.resolve({ id: sessionID })
        },
        shell: {
            hook: (): Promise<{ dispose(): Promise<void> }> => Promise.resolve({ dispose: noop })
        },
        tool: {
            hook: (): Promise<{ dispose(): Promise<void> }> => Promise.resolve({ dispose: noop }),
            transform: (): Promise<{ dispose(): Promise<void> }> => Promise.resolve({ dispose: noop })
        }
    } as const;

    const cleanup = await plugin.setup(ctx as unknown as Context);
    const event = createEvent() as unknown as PermissionEvaluation;

    try {
        await Promise.all(evaluateCallbacks.map((callback) => Promise.resolve(callback(event))));

        return {
            event,
            fetchCalls
        };
    } finally {
        if (cleanup) {
            await cleanup();
        }
    }
};

describe("autoApprove config normalization", () => {
    supportedPlatform("treats autoApprove: true as onEscalate ask", async () => {
        const { event, fetchCalls } = await runAutoApprovePermission(true);

        expect(fetchCalls).toBe(SINGLE_FETCH);
        expect(event.effect).toBe("ask");
        expect(event.message).toBeUndefined();
    });

    supportedPlatform("denies escalations when autoApprove.onEscalate is deny", async () => {
        const { event, fetchCalls } = await runAutoApprovePermission({
            enabled: true,
            onEscalate: "deny"
        });

        expect(fetchCalls).toBe(SINGLE_FETCH);
        expect(event.effect).toBe("deny");
        expect(event.message).toBe(
            "The command was rejected by an automated review because its safety and authorization could not be confirmed."
        );
    });
});
