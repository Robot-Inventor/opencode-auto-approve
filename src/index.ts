import { Plugin } from "@opencode/plugin";
import { createMxcRuntime } from "./sandbox.js";
import { parseSandboxOptions } from "./options.js";
import { registerUnsandboxedShell } from "./unsandboxed.js";
import { resolveHostShell } from "./shell.js";

const disposeRegistrations = async (
    toolRegistration: { dispose(): Promise<void> } | null,
    shellHook: { dispose(): Promise<void> } | null,
    runtime: { dispose(): void }
): Promise<void> => {
    try {
        if (toolRegistration !== null) {
            await toolRegistration.dispose();
        }
    } finally {
        try {
            if (shellHook !== null) {
                await shellHook.dispose();
            }
        } finally {
            runtime.dispose();
        }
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

        try {
            shellHook = await ctx.shell.hook("create.before", (event) => {
                observedShell = event.shell;
                runtime.prepare(event);
            });

            toolRegistration = await registerUnsandboxedShell(ctx, () => observedShell ?? resolveHostShell());
        } catch (error) {
            await disposeRegistrations(toolRegistration, shellHook, runtime).catch(() => null);

            throw error;
        }

        return async (): Promise<void> => {
            await disposeRegistrations(toolRegistration, shellHook, runtime);
        };
    }
});
