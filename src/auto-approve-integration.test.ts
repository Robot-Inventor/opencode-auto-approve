import { DEFAULT_HOST_SHELL, isolateDataDirectory } from "./unsandboxed-test-helpers";
import { TEST_KEY, createJsonResponse } from "./fetch-test-helpers";
import { afterAll, describe, expect, test } from "vitest";
import { createReviewBody, createSessionMessages } from "./auto-approve-test-helpers";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import { Error as ToolError } from "@opencode/plugin/promise/tool";
import { createReviewLog } from "./review-log";
import { registerAutoApprove } from "./auto-approve";
import { registerUnsandboxedShell } from "./unsandboxed";

const SESSION_ID = "ses_1";
const MESSAGE_ID = "m_target";
const TOOL_CALL_ID = "call_target";
const COMMAND = "echo integrated";
const disposeDataDirectory = isolateDataDirectory();

afterAll(disposeDataDirectory);

interface PermissionInput {
    action: string;
    metadata: Record<string, unknown>;
    resources: readonly string[];
    sessionID: PermissionEvaluation["sessionID"];
    source: NonNullable<PermissionEvaluation["source"]>;
}

interface ToolResult {
    content?: string;
    metadata?: Record<string, unknown>;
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
    ): Promise<ToolResult>;
}

type EvaluateCallback = (event: PermissionEvaluation) => Promise<void> | void;

const createIntegrationContext = (): { ctx: Context; tool: () => TestTool } => {
    let evaluate: EvaluateCallback | null = null;
    const tools: TestTool[] = [];
    const ctx = {
        location: {
            directory: process.cwd(),
            project: {
                id: "prj_test"
            }
        },
        permission: {
            assert: async (input: PermissionInput): Promise<void> => {
                if (evaluate === null) throw new Error("evaluate hook was not registered");

                const event: PermissionEvaluation = {
                    action: input.action,
                    effect: "ask",
                    metadata: input.metadata,
                    resources: input.resources,
                    sessionID: input.sessionID,
                    source: input.source
                };

                await evaluate(event);

                if (event.effect === "deny") {
                    throw new ToolError({ message: event.message ?? "The command was rejected." });
                }
            },
            hook: (name: string, callback: EvaluateCallback): Promise<{ dispose(): Promise<void> }> => {
                if (name !== "evaluate") throw new Error(`unexpected hook: ${name}`);

                evaluate = callback;

                return Promise.resolve({
                    dispose: (): Promise<void> => Promise.resolve()
                });
            }
        },
        session: {
            context: (): Promise<readonly unknown[]> => Promise.resolve(createSessionMessages({ command: COMMAND })),
            get: ({ sessionID }: { sessionID: string }) => Promise.resolve({ id: sessionID }),
            synthetic: (): Promise<Record<string, never>> => Promise.resolve({})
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

    return {
        ctx: ctx as unknown as Context,
        tool: (): TestTool => {
            const [tool] = tools;

            if (typeof tool === "undefined") throw new Error("tool was not registered");

            return tool;
        }
    };
};

describe("auto-approve integration with shell_unsandboxed", () => {
    test("records the review on the tool result through the shared review log", async () => {
        const body = createReviewBody();
        const reviewLog = createReviewLog();
        const { ctx, tool } = createIntegrationContext();
        const shellRegistration = await registerUnsandboxedShell(ctx, () => DEFAULT_HOST_SHELL, reviewLog);
        const autoApproveRegistration = await registerAutoApprove(ctx, {
            apiKey: TEST_KEY,
            fetchImpl: () => Promise.resolve(createJsonResponse(body)),
            reviewLog
        });

        const result = await tool().execute(
            {
                command: COMMAND,
                reason: "Check the integrated command output."
            },
            {
                agent: "build",
                id: TOOL_CALL_ID,
                messageID: MESSAGE_ID,
                progress: (): Promise<void> => Promise.resolve(),
                sessionID: SESSION_ID,
                signal: new AbortController().signal
            }
        );

        expect(result.content).toContain("integrated");
        expect(result.metadata?.["autoApprove"]).toEqual({
            decision: "allow",
            ok: true,
            response: body
        });

        expect(reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toBeUndefined();

        await Promise.all([shellRegistration.dispose(), autoApproveRegistration.dispose()]);
    });
});
