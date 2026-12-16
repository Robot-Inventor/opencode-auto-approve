import { describe, expect, test } from "vitest";
import type { Context } from "@opencode/plugin/promise/plugin";
import plugin from "./index.js";

const windowsOnly = process.platform === "win32" ? test : test.skip;

describe("plugin lifecycle", () => {
    windowsOnly("disposes the shell hook and tool registration on cleanup", async () => {
        let hookDisposed = false;
        let permissionDisposed = false;
        let toolDisposed = false;
        let toolAdded = false;
        let toolHookDisposed = false;
        const updatedTools: string[] = [];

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
                        update: (id: string): void => {
                            updatedTools.push(id);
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
        expect(updatedTools).toEqual(expect.arrayContaining(["grep", "glob"]));
        expect(hookDisposed).toBe(true);
        expect(permissionDisposed).toBe(true);
        expect(toolDisposed).toBe(true);
        expect(toolHookDisposed).toBe(true);
    });
});
