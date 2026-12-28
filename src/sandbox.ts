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
    onStdoutLine?: ((line: string) => boolean) | undefined;
    signal: AbortSignal;
    timeoutMs: number;
}

interface MxcRuntime {
    dispose(): void;
    readonly pathPolicy: SandboxPathPolicy;
    prepare(event: ShellCreateEvent): void;
    /** Re-scans the workspace so path rules cover files created since the last command. */
    refresh(): SandboxPathPolicy;
    run(input: SandboxCommandInput): Promise<HostProcessResult>;
}

interface PrepareContext {
    options: SandboxOptions;
    pathPolicy: SandboxPathPolicy;
    runtimeDirectory: string;
    takeRefresh(): SandboxPathPolicy;
    workspace: string;
    mxcExecutable: string;
}

interface JobConfigInput {
    commandLine: string;
    cwd: string;
    env: string[];
    policies: SandboxPolicies;
}

const removeJobFile = (configPath: string): void => {
    fs.rmSync(configPath, { force: true });
};

const createJobPath = (runtimeDirectory: string): string => path.join(runtimeDirectory, `job-${randomUUID()}.json`);

const writeJobConfig = (configPath: string, input: JobConfigInput): void => {
    const config: Record<string, unknown> = {
        ...platform.sandbox.createBackendConfig(input.policies.capabilities),
        containment: platform.sandbox.containment,
        filesystem: {
            deniedPaths: input.policies.deniedPaths,
            readonlyPaths: input.policies.readonlyPaths,
            readwritePaths: input.policies.readwritePaths
        },
        lifecycle: {
            destroyOnExit: true
        },
        network: input.policies.network,
        process: {
            commandLine: input.commandLine,
            cwd: input.cwd,
            env: input.env,
            inheritDefaultEnv: true,
            timeout: NO_TIMEOUT_MS
        },
        version: MXC_VERSION
    };

    fs.writeFileSync(configPath, JSON.stringify(config), "utf8");
};

const createRun =
    (context: PrepareContext): MxcRuntime["run"] =>
    async (input) => {
        const configPath = createJobPath(context.runtimeDirectory);
        const policies = createPolicies(
            createSearchPathPolicy(context.pathPolicy, context.runtimeDirectory),
            context.options
        );

        try {
            writeJobConfig(configPath, {
                commandLine: platform.shell.buildArgvCommandLine(input.executable, input.args),
                cwd: path.resolve(context.workspace, input.cwd),
                env: platform.sandbox.buildEnvironmentEntries(process.env),
                policies
            });

            return await runHostProcess({
                args: ["--config", configPath],
                command: context.mxcExecutable,
                cwd: context.workspace,
                env: process.env,
                onStdoutLine: input.onStdoutLine,
                signal: input.signal,
                timeoutMs: input.timeoutMs
            });
        } finally {
            removeJobFile(configPath);
        }
    };

const createPrepare =
    (context: PrepareContext): ((event: ShellCreateEvent) => void) =>
    (event) => {
        const configPath = createJobPath(context.runtimeDirectory);

        try {
            const cwd = path.resolve(context.workspace, event.cwd);
            const commandShell = platform.shell.resolveSandboxShell(event.shell);
            const commandLine = platform.shell.buildProcessCommandLine(commandShell, event.command);
            const refreshed = context.takeRefresh();

            writeJobConfig(configPath, {
                commandLine,
                cwd,
                env: platform.sandbox.buildEnvironmentEntries(event.env),
                policies: createPolicies(refreshed, context.options)
            });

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
            platform.sandbox.installExecutable(platform.sandbox.resolveExecutable(), mxcExecutable);
            platform.sandbox.probe(mxcExecutable, options.network);
            fs.mkdirSync(configDirectory, { recursive: true });

            return createSandboxPathPolicy(workspace, options, { configDirectory, runtimeDirectory });
        } catch (error) {
            fs.rmSync(runtimeDirectory, { force: true, recursive: true });

            throw error;
        }
    })();

    // The hard-link guard refreshes before each command; prepare reuses that scan so one command triggers one scan.
    let pendingRefresh: SandboxPathPolicy | null = null;

    const takeRefresh = (): SandboxPathPolicy => {
        const refreshed = pendingRefresh ?? refreshSandboxPathPolicy(pathPolicy, workspace);

        pendingRefresh = null;

        return refreshed;
    };

    const context: PrepareContext = {
        mxcExecutable,
        options,
        pathPolicy,
        runtimeDirectory,
        takeRefresh,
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
        refresh: (): SandboxPathPolicy => {
            const refreshed = refreshSandboxPathPolicy(pathPolicy, workspace);

            pendingRefresh = refreshed;

            return refreshed;
        },
        run
    };
};

export { createMxcRuntime, type MxcRuntime };
