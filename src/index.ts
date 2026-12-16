import { Plugin } from "@opencode/plugin";
import { createMxcRuntime } from "./sandbox.js";
import { parseSandboxOptions } from "./options.js";
import { registerFileAccessGuard } from "./file-guard.js";
import { registerSandboxedSearch } from "./sandboxed-search.js";
import { registerUnsandboxedShell } from "./unsandboxed.js";
import { resolveHostShell } from "./shell.js";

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

        const options = parseSandboxOptions(ctx.options);
        const runtime = createMxcRuntime(ctx.location.directory, options);
        let observedShell: string | null = null;
        let shellHook: { dispose(): Promise<void> } | null = null;
        let toolRegistration: { dispose(): Promise<void> } | null = null;
        let fileGuard: { dispose(): Promise<void> } | null = null;
        let searchRegistration: { dispose(): Promise<void> } | null = null;

        try {
            shellHook = await ctx.shell.hook("create.before", (event) => {
                observedShell = event.shell;
                runtime.prepare(event);
            });

            fileGuard = await registerFileAccessGuard(ctx, runtime.pathPolicy, options.onUnpermittedPath);
            toolRegistration = await registerUnsandboxedShell(ctx, () => observedShell ?? resolveHostShell());
            searchRegistration = await registerSandboxedSearch(ctx, runtime);
        } catch (error) {
            await disposeRegistrations([toolRegistration, searchRegistration, shellHook, fileGuard], runtime).catch(
                () => null
            );

            throw error;
        }

        return async (): Promise<void> => {
            await disposeRegistrations([toolRegistration, searchRegistration, shellHook, fileGuard], runtime);
        };
    }
});
