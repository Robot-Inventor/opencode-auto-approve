import type { Context } from "@opencode/plugin/promise/plugin";
import type { MxcRuntime } from "./sandbox";
import { hardLinkCoverageMessage } from "./sensitive-paths";

const SANDBOXED_SHELL_TOOL = "shell";

const hardLinkBlockMessage = (paths: readonly string[]): string =>
    `${hardLinkCoverageMessage(paths)} Remove the extra hard links or replace the files with independent copies.`;

const registerHardLinkGuard = async (ctx: Context, runtime: MxcRuntime): Promise<{ dispose(): Promise<void> }> =>
    ctx.tool.hook("execute.before", (event) => {
        if (event.tool !== SANDBOXED_SHELL_TOOL) return;

        const { unresolvedHardLinks } = runtime.refresh();

        if (unresolvedHardLinks.length) throw new Error(hardLinkBlockMessage(unresolvedHardLinks));
    });

export { registerHardLinkGuard };
