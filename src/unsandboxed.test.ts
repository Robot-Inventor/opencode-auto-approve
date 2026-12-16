import { describe, expect, test } from "bun:test";
import type { Context } from "@opencode/plugin/promise/plugin";
import { registerUnsandboxedShell } from "./unsandboxed.js";

const windowsOnly = process.platform === "win32" ? test : test.skip;

interface PermissionInput {
    action?: unknown;
    resources?: unknown;
    save?: unknown;
}

interface TestTool {
    execute(
        input: unknown,
        context: {
            agent: string;
            id: string;
            messageID: string;
            progress(): Promise<void>;
            sessionID: string;
            signal: AbortSignal;
        }
    ): Promise<{ content?: string }>;
}

describe("shell_unsandboxed", () => {
    windowsOnly("requests permission and executes the command", async () => {
        const permissions: PermissionInput[] = [];
        const tools: TestTool[] = [];

        const ctx = {
            location: {
                directory: process.cwd()
            },
            permission: {
                assert: (input: PermissionInput): Promise<void> => {
                    permissions.push(input);

                    return Promise.resolve();
                }
            },
            tool: {
                transform: async (
                    callback: (editor: { add(tool: TestTool): void }) => void
                ): Promise<{ dispose(): Promise<void> }> => {
                    callback({
                        add: (tool: TestTool): void => {
                            tools.push(tool);
                        }
                    });

                    return Promise.resolve({
                        dispose: (): Promise<void> => Promise.resolve()
                    });
                }
            }
        } as const;

        const registration = await registerUnsandboxedShell(
            ctx as unknown as Context,
            () => process.env["ComSpec"] ?? "cmd.exe"
        );

        const [tool] = tools;

        if (typeof tool === "undefined") throw new Error("tool was not registered");

        const toolContext = {
            agent: "build",
            id: "call_test",
            messageID: "msg_test",
            progress: (): Promise<void> => Promise.resolve(),
            sessionID: "ses_test",
            signal: new AbortController().signal
        } as const;

        const result = await tool.execute({ command: "echo unsandboxed-ok" }, toolContext);
        const quoted = await tool.execute({ command: 'echo "hello world"' }, toolContext);
        const [permissionInput] = permissions;

        if (typeof permissionInput === "undefined") throw new Error("permission was not requested");

        expect(permissionInput.action).toBe("shell_unsandboxed");
        expect(permissionInput.resources).toEqual(["echo unsandboxed-ok"]);
        expect("save" in permissionInput).toBe(false);
        expect(result.content).toContain("unsandboxed-ok");
        expect(quoted.content).toContain('"hello world"');
        expect(quoted.content).not.toContain('\\"');

        await registration.dispose();
    });
});
