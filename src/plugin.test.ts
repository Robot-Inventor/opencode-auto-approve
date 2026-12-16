import { describe, expect, test } from "bun:test";
import type { Context } from "@opencode/plugin/promise/plugin";
import plugin from "./index.js";

const windowsOnly = process.platform === "win32" ? test : test.skip;

describe("plugin lifecycle", () => {
    windowsOnly("disposes the shell hook and tool registration on cleanup", async () => {
        let hookDisposed = false;
        let toolDisposed = false;
        let toolAdded = false;

        const noop = (): Promise<void> => Promise.resolve();

        const ctx = {
            location: {
                directory: process.cwd()
            },
            options: {},
            permission: {
                assert: noop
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
                transform: (
                    callback: (editor: { add(tool: unknown): void }) => void
                ): Promise<{ dispose(): Promise<void> }> => {
                    callback({
                        add: (): void => {
                            toolAdded = true;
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
        expect(hookDisposed).toBe(true);
        expect(toolDisposed).toBe(true);
    });
});
