import { type ToolContext, Error as ToolError } from "@opencode/plugin/promise/tool";
import type { Context } from "@opencode/plugin/promise/plugin";

interface PermissionRequest {
    command: string;
    context: ToolContext;
    ctx: Context;
    cwd: string;
    reason: string;
    shell: string;
    workspace: string;
}

const USER_REJECTION_MESSAGE = "The user rejected execution of this command.";
const ERROR_TAG_KEY = "_tag";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

// OpenCode does not export its permission error classes, so rejections are classified by tag.
const readErrorTag = (value: unknown): string | null => {
    if (!isRecord(value)) return null;

    const tag = value[ERROR_TAG_KEY];

    return typeof tag === "string" ? tag : null;
};

const requestPermission = async (input: PermissionRequest): Promise<void> => {
    try {
        await input.ctx.permission.assert({
            action: "shell_unsandboxed",
            agent: input.context.agent,
            metadata: {
                command: input.command,
                reason: input.reason,
                shell: input.shell,
                workdir: input.cwd,
                workspace: input.workspace
            },
            resources: [input.command],
            sessionID: input.context.sessionID,
            source: {
                id: input.context.id,
                messageID: input.context.messageID,
                type: "tool"
            }
        });
    } catch (error) {
        if (error instanceof ToolError) {
            if (readErrorTag(error.error) === "Permission.CorrectedError") {
                throw new ToolError({
                    error: error.error,
                    message: `${USER_REJECTION_MESSAGE} Reason: ${error.message}`
                });
            }

            throw error;
        }

        if (readErrorTag(error) === "Permission.DeclinedError") {
            throw new ToolError({ message: USER_REJECTION_MESSAGE });
        }

        throw error;
    }
};

export { requestPermission };
