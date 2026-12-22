import { type HostProcessResult, runHostProcess } from "./host-process";
import { MXC_CONFIG_ENV, MXC_VERSION } from "./mxc";
import {
    type SandboxPathPolicy,
    createSandboxPathPolicy,
    createSearchPathPolicy,
    refreshSandboxPathPolicy
} from "./path-policy";
import { type SandboxPolicies, createPolicies } from "./sandbox-policy";
import type { SandboxOptions } from "./options";
import fs from "node:fs";
import path from "node:path";
import { platform } from "./platform";
import { randomUUID } from "node:crypto";

const NO_TIMEOUT_MS = 0;
const NO_HARD_LINKED_PATHS = 0;

interface ShellCreateEvent {
    command: string;
    cwd: string;
    timeout: number;
    shell: string;
    env: Record<string, string | undefined>;
}

interface SandboxCommandInput {
    args: string[];
    cwd: string;
    executable: string;
    onStdoutLine?: (line: string) => boolean;
    signal: AbortSignal;
    timeoutMs: number;
}

interface MxcRuntime {
    dispose(): void;
    readonly pathPolicy: SandboxPathPolicy;
    prepare(event: ShellCreateEvent): void;
    run(input: SandboxCommandInput): Promise<HostProcessResult>;
}

interface PrepareContext {
    options: SandboxOptions;
    pathPolicy: SandboxPathPolicy;
    runtimeDirectory: string;
    workspace: string;
    mxcExecutable: string;
}

interface JobConfigInput {
    commandLine: string;
    cwd: string;
    env: string[];
    policies: SandboxPolicies;
}

const createCurrentPolicies = (context: PrepareContext): SandboxPolicies => {
    const refreshed = refreshSandboxPathPolicy(context.pathPolicy, context.workspace);

    if (refreshed.hardLinkedPaths.length !== NO_HARD_LINKED_PATHS) {
        throw new Error(
            `Blocked by sandbox: ${refreshed.hardLinkedPaths.join(", ")} can be reached through additional hard links ` +
                "that path-based rules cannot cover. Remove the extra hard links or replace the files with independent copies."
        );
    }

    return createPolicies(refreshed, context.options);
};

const createSearchPolicies = (context: PrepareContext): SandboxPolicies =>
    createPolicies(createSearchPathPolicy(context.pathPolicy, context.runtimeDirectory), context.options);

const removeJobFile = (configPath: string): void => {
    fs.rmSync(configPath, { force: true });
};

const createJobConfig = ({ commandLine, cwd, env, policies }: JobConfigInput): Record<string, unknown> => ({
    ...platform.sandbox.createBackendConfig(policies.capabilities),
    containment: platform.sandbox.containment,
    filesystem: {
        deniedPaths: policies.deniedPaths,
        readonlyPaths: policies.readonlyPaths,
        readwritePaths: policies.readwritePaths
    },
    lifecycle: {
        destroyOnExit: true
    },
    network: policies.network,
    process: {
        commandLine,
        cwd,
        env,
        inheritDefaultEnv: true,
        timeout: NO_TIMEOUT_MS
    },
    version: MXC_VERSION
});

const createRun =
    (context: PrepareContext): MxcRuntime["run"] =>
    async (input) => {
        const configPath = path.join(context.runtimeDirectory, `job-${randomUUID()}.json`);
        const commandLine = platform.shell.buildArgvCommandLine(input.executable, input.args);

        const config = createJobConfig({
            commandLine,
            cwd: path.resolve(context.workspace, input.cwd),
            env: platform.sandbox.buildEnvironmentEntries(process.env),
            policies: createSearchPolicies(context)
        });

        try {
            fs.writeFileSync(configPath, JSON.stringify(config), "utf8");

            return await runHostProcess({
                args: ["--config", configPath],
                command: context.mxcExecutable,
                cwd: context.workspace,
                env: process.env,
                signal: input.signal,
                timeoutMs: input.timeoutMs,
                ...(typeof input.onStdoutLine === "undefined"
                    ? {}
                    : {
                          onStdoutLine: input.onStdoutLine
                      })
            });
        } finally {
            removeJobFile(configPath);
        }
    };

const createPrepare =
    (context: PrepareContext): ((event: ShellCreateEvent) => void) =>
    (event) => {
        const id = randomUUID();
        const configPath = path.join(context.runtimeDirectory, `job-${id}.json`);

        try {
            const cwd = path.resolve(context.workspace, event.cwd);
            const commandShell = platform.shell.resolveSandboxShell(event.shell);
            const commandLine = platform.shell.buildProcessCommandLine(commandShell, event.command);
            const config = createJobConfig({
                commandLine,
                cwd,
                env: platform.sandbox.buildEnvironmentEntries(event.env),
                policies: createCurrentPolicies(context)
            });

            fs.writeFileSync(configPath, JSON.stringify(config), "utf8");
            event.env[MXC_CONFIG_ENV] = configPath;
            platform.shell.applyLaunchEnvironment?.({
                configPath,
                env: event.env,
                executable: context.mxcExecutable,
                shell: event.shell
            });

            event.command = platform.shell.buildLaunchCommand(event.shell, context.mxcExecutable, configPath);
        } catch (error) {
            removeJobFile(configPath);

            throw error;
        }
    };

const createMxcRuntime = (workspaceInput: string, options: SandboxOptions, configDirectory: string): MxcRuntime => {
    const workspace = path.resolve(workspaceInput);
    const runtimeDirectory = platform.sandbox.createRuntimeDirectory();
    const mxcExecutable = path.join(runtimeDirectory, platform.sandbox.executableName);
    const pathPolicy = ((): SandboxPathPolicy => {
        try {
            // The sandbox can write to the workspace, so run a private copy outside it.
            platform.sandbox.installExecutable(platform.sandbox.resolveExecutable(), mxcExecutable);
            platform.sandbox.probe(mxcExecutable, options.network);
            fs.mkdirSync(configDirectory, { recursive: true });

            return createSandboxPathPolicy(workspace, options, { configDirectory, runtimeDirectory });
        } catch (error) {
            fs.rmSync(runtimeDirectory, { force: true, recursive: true });

            throw error;
        }
    })();

    const context: PrepareContext = {
        mxcExecutable,
        options,
        pathPolicy,
        runtimeDirectory,
        workspace
    };

    const prepare = createPrepare(context);
    const run = createRun(context);

    let disposed = false;

    const dispose = (): void => {
        if (disposed) return;

        disposed = true;
        fs.rmSync(runtimeDirectory, { force: true, recursive: true });
    };

    return {
        dispose,
        pathPolicy,
        prepare,
        run
    };
};

export { createMxcRuntime, type MxcRuntime };
