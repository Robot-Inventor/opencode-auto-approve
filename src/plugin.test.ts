import { afterAll, describe, expect, test } from "vitest";
import type { Context } from "@opencode/plugin/promise/plugin";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";
import plugin from "./index";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;
const originalXdgConfigHome = process.env["XDG_CONFIG_HOME"];

process.env["XDG_CONFIG_HOME"] = path.join(os.tmpdir(), `opencode-auto-approve-plugin-config-${String(process.pid)}`);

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
