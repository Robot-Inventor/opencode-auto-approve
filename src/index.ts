import { type MxcRuntime, createMxcRuntime } from "./sandbox";
import { type SandboxOptions, loadSandboxOptions, resolveSandboxConfigDirectory } from "./options";
import { isSupportedPlatform, platform } from "./platform";
import type { Context } from "@opencode/plugin/promise/plugin";
import { Plugin } from "@opencode/plugin";
import { createReviewLog } from "./review-log";
import { registerAutoApprove } from "./auto-approve";
import { registerFileAccessGuard } from "./file-guard";
import { registerSandboxedSearch } from "./sandboxed-search";
import { registerUnsandboxedShell } from "./unsandboxed";

interface Registration {
    dispose(): Promise<void>;
}

const disposeRegistrations = async (
    registrations: Array<Registration | null>,
    runtime: { dispose(): void }
): Promise<void> => {
    try {
        const disposals = registrations.flatMap((registration) =>
            registration === null ? [] : [Promise.resolve().then(() => registration.dispose())]
        );

        const results = await Promise.allSettled(disposals);
        const failure = results.find((result) => result.status === "rejected");

        if (failure) throw failure.reason;
    } finally {
        runtime.dispose();
    }
};

const setupRegistrations = async (
    ctx: Context,
    options: SandboxOptions,
    runtime: MxcRuntime
): Promise<Array<Registration | null>> => {
    const reviewLog = createReviewLog();
    const registrations: Array<Registration | null> = [];
    let observedShell: string | null = null;

    try {
        registrations.push(
            await ctx.shell.hook("create.before", (event) => {
                observedShell = event.shell;
                runtime.prepare(event);
            })
        );

        registrations.push(await registerFileAccessGuard(ctx, runtime.pathPolicy, options.onUnpermittedPath));

        registrations.push(
            await registerUnsandboxedShell(ctx, () => observedShell ?? platform.shell.resolveHostShell(), reviewLog)
        );

        registrations.push(
            await ctx.tool.transform((editor) => {
                editor.update("shell", (tool) => {
                    tool.description = `${tool.description}\n\nThis tool runs inside the ${platform.displayName} sandbox. Always try this tool first for shell commands. If the sandbox blocks a command, use shell_unsandboxed instead; it runs directly on the host and requires user approval.`;
                });
            })
        );

        const autoApprove =
            typeof options.autoApprove === "boolean"
                ? {
                      enabled: options.autoApprove,
                      onEscalate: "ask" as const
                  }
                : options.autoApprove;

        registrations.push(await registerSandboxedSearch(ctx, runtime));

        registrations.push(
            autoApprove.enabled
                ? await registerAutoApprove(ctx, {
                      onEscalate: autoApprove.onEscalate,
                      reviewLog
                  })
                : null
        );
    } catch (error) {
        await disposeRegistrations(registrations, runtime).catch(() => null);

        throw error;
    }

    return registrations;
};

export default Plugin.define({
    id: "opencode-auto-approve",
    async setup(ctx) {
        if (!isSupportedPlatform) return;

        const configDirectory = resolveSandboxConfigDirectory();
        const options = loadSandboxOptions(configDirectory);
        const runtime = createMxcRuntime(ctx.location.directory, options, configDirectory);
        const registrations = await setupRegistrations(ctx, options, runtime);

        return async (): Promise<void> => {
            await disposeRegistrations(registrations, runtime);
        };
    }
});
