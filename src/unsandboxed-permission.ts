import { type ToolContext, Error as ToolError } from "@opencode/plugin/promise/tool";
import type { Context } from "@opencode/plugin/promise/plugin";

const USER_REJECTION_MESSAGE = "The user rejected execution of this command.";

const isTaggedError = (value: unknown, tag: string): boolean =>
    typeof value === "object" && value !== null && Reflect.get(value, "_tag") === tag;

const requestPermission = async (
    ctx: Context,
    context: ToolContext,
    input: { command: string; cwd: string; reason: string; shell: string; workspace: string }
): Promise<void> => {
    try {
        await ctx.permission.assert({
            action: "shell_unsandboxed",
            agent: context.agent,
            metadata: {
                command: input.command,
                reason: input.reason,
                shell: input.shell,
                workdir: input.cwd,
                workspace: input.workspace
            },
            resources: [input.command],
            sessionID: context.sessionID,
            source: {
                id: context.id,
                messageID: context.messageID,
                type: "tool"
            }
        });
    } catch (error) {
        if (error instanceof ToolError) {
            if (isTaggedError(error.error, "Permission.CorrectedError")) {
                throw new ToolError({
                    error: error.error,
                    message: `${USER_REJECTION_MESSAGE} Reason: ${error.message}`
                });
            }

            throw error;
        }

        if (isTaggedError(error, "Permission.DeclinedError")) {
            throw new ToolError({ message: USER_REJECTION_MESSAGE });
        }

        throw error;
    }
};

export { requestPermission };
