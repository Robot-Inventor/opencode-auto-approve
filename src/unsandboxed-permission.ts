import type { Context } from "@opencode/plugin/promise/plugin";
import type { ToolContext } from "@opencode/plugin/promise/tool";

interface PermissionRequest {
    command: string;
    context: ToolContext;
    ctx: Context;
    cwd: string;
    shell: string;
    workspace: string;
}

const requestPermission = async (input: PermissionRequest): Promise<void> => {
    await input.ctx.permission.assert({
        action: "shell_unsandboxed",
        agent: input.context.agent,
        metadata: {
            command: input.command,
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
};

export { requestPermission };
