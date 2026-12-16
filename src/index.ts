import { loadSandboxOptions, resolveSandboxConfigDirectory } from "./options";
import { Plugin } from "@opencode/plugin";
import { createMxcRuntime } from "./sandbox";
import { registerFileAccessGuard } from "./file-guard";
import { registerSandboxedSearch } from "./sandboxed-search";
import { registerUnsandboxedShell } from "./unsandboxed";
import { resolveHostShell } from "./shell";

const disposeRegistrations = async (
    registrations: Array<{ dispose(): Promise<void> } | null>,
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

export default Plugin.define({
    id: "opencode-auto-approve",
    async setup(ctx) {
        if (process.platform !== "win32") return;

        const configDirectory = resolveSandboxConfigDirectory();
        const options = loadSandboxOptions(configDirectory);
        const runtime = createMxcRuntime(ctx.location.directory, options, configDirectory);
        let observedShell: string | null = null;
        let shellHook: { dispose(): Promise<void> } | null = null;
        let toolRegistration: { dispose(): Promise<void> } | null = null;
        let shellGuidance: { dispose(): Promise<void> } | null = null;
        let fileGuard: { dispose(): Promise<void> } | null = null;
        let searchRegistration: { dispose(): Promise<void> } | null = null;

        try {
            shellHook = await ctx.shell.hook("create.before", (event) => {
                observedShell = event.shell;
                runtime.prepare(event);
            });

            fileGuard = await registerFileAccessGuard(ctx, runtime.pathPolicy, options.onUnpermittedPath);
            toolRegistration = await registerUnsandboxedShell(ctx, () => observedShell ?? resolveHostShell());
            shellGuidance = await ctx.tool.transform((editor) => {
                editor.update("shell", (tool) => {
                    tool.description = `${tool.description}\n\nThis tool runs inside the Windows sandbox. Always try this tool first for shell commands. If the sandbox blocks a command, use shell_unsandboxed instead; it runs directly on the host and requires user approval.`;
                });
            });

            searchRegistration = await registerSandboxedSearch(ctx, runtime);
        } catch (error) {
            await disposeRegistrations(
                [toolRegistration, shellGuidance, searchRegistration, shellHook, fileGuard],
                runtime
            ).catch(() => null);

            throw error;
        }

        return async (): Promise<void> => {
            await disposeRegistrations(
                [toolRegistration, shellGuidance, searchRegistration, shellHook, fileGuard],
                runtime
            );
        };
    }
});
