import { type ReviewLog, createReviewLog } from "./review-log";
import type { Context } from "@opencode/plugin/promise/plugin";
import { expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";
import { registerUnsandboxedShell } from "./unsandboxed";

const DEFAULT_HOST_SHELL =
    process.platform === "win32" ? (process.env["ComSpec"] ?? "cmd.exe") : platform.shell.resolveHostShell();

const isolateDataDirectory = (): (() => void) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));
    process.env["XDG_DATA_HOME"] = root;

    return (): void => {
        fs.rmSync(root, { force: true, recursive: true });
    };
};

interface PermissionInput {
    action?: unknown;
    metadata?: Record<string, unknown>;
    resources?: unknown;
    save?: unknown;
}

interface SyntheticInput {
    description?: string;
    metadata?: Record<string, unknown>;
    sessionID: string;
    text: string;
}

interface ToolResult {
    content?: string;
    metadata?: Record<string, unknown>;
}

interface TestTool {
    options?: { codemode?: boolean };
    execute(
        input: unknown,
        context: {
            agent: string;
            automation?: { id: string };
            id: string;
            messageID: string;
            progress(): Promise<void>;
            sessionID: string;
            signal: AbortSignal;
        }
    ): Promise<ToolResult>;
}

interface TestSetup {
    registration: { dispose(): Promise<void> };
    tool: TestTool;
}

interface TestHarness {
    permissions: PermissionInput[];
    setup: () => Promise<TestSetup>;
    toolContext: {
        agent: string;
        automation?: { id: string };
        id: string;
        messageID: string;
        progress(): Promise<void>;
        sessionID: string;
        signal: AbortSignal;
    };
    waitForNotification: () => Promise<SyntheticInput>;
}

interface HarnessOptions {
    automation?: string;
    permissionError?: Error;
    reviewLog?: ReviewLog | undefined;
    shell?: string;
    signal?: AbortSignal;
}

const createPermissionAssert =
    (options: HarnessOptions, permissions: PermissionInput[]) =>
    (input: PermissionInput): Promise<void> => {
        permissions.push(input);

        if (typeof options.permissionError !== "undefined") {
            return Promise.reject(options.permissionError);
        }

        return Promise.resolve();
    };

const createHarness = (options: HarnessOptions = {}): TestHarness => {
    const permissions: PermissionInput[] = [];
    const tools: TestTool[] = [];
    const notifications: SyntheticInput[] = [];
    let notifyListener: ((input: SyntheticInput) => void) | null = null;

    const ctx = {
        location: {
            directory: process.cwd(),
            project: {
                id: "prj_test"
            }
        },
        permission: {
            assert: createPermissionAssert(options, permissions)
        },
        session: {
            synthetic: (input: SyntheticInput): Promise<Record<string, never>> => {
                notifications.push(input);
                notifyListener?.(input);

                return Promise.resolve({});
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

    const baseToolContext = {
        agent: "build",
        id: "call_test",
        messageID: "msg_test",
        progress: (): Promise<void> => Promise.resolve(),
        sessionID: "ses_test",
        signal: options.signal ?? new AbortController().signal
    } as const;

    const toolContext =
        typeof options.automation === "undefined"
            ? baseToolContext
            : {
                  ...baseToolContext,
                  automation: {
                      id: options.automation
                  }
              };

    const waitForNotification = (): Promise<SyntheticInput> => {
        const [first] = notifications;

        if (typeof first !== "undefined") return Promise.resolve(first);

        return new Promise<SyntheticInput>((resolve) => {
            notifyListener = resolve;
        });
    };

    const setup = async (): Promise<TestSetup> => {
        const registration = await registerUnsandboxedShell(
            ctx as unknown as Context,
            () => options.shell ?? DEFAULT_HOST_SHELL,
            options.reviewLog ?? createReviewLog()
        );

        const [tool] = tools;

        if (typeof tool === "undefined") throw new Error("tool was not registered");

        return {
            registration,
            tool
        };
    };

    return {
        permissions,
        setup,
        toolContext,
        waitForNotification
    };
};

const expectBackgroundStart = (result: ToolResult): { outputPath: string; pid: number; shellID: unknown } => {
    expect(result.content).toContain("Command moved to the background");
    expect(result.content).toContain("You will be notified automatically");

    const { fullOutputPath: outputPath, pid, shellID } = result.metadata ?? {};

    expect(typeof shellID).toBe("string");
    expect(typeof pid).toBe("number");
    expect(typeof outputPath).toBe("string");

    return {
        outputPath: String(outputPath),
        pid: Number(pid),
        shellID
    };
};

const expectCompletedNotification = (notification: SyntheticInput): void => {
    expect(notification.text).toContain('<background-result kind="shell"');
    expect(notification.text).toContain('state="completed"');
};

const expectEscapedCommandNotification = (notification: SyntheticInput, command: string): void => {
    expect(notification.text).toContain("&quot;");
    expect(notification.text).toContain("&gt;");
    expect(notification.text).not.toContain(`command="${command}"`);
};

export {
    DEFAULT_HOST_SHELL,
    createHarness,
    expectBackgroundStart,
    expectCompletedNotification,
    expectEscapedCommandNotification,
    isolateDataDirectory
};
