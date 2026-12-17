import { type HostProcessResult, runHostProcess } from "./host-process";
import { MXC_CONFIG_ENV, MXC_LAUNCH_ENV, createRuntimeDirectory, probeMxc, resolveWxcExecutable } from "./mxc";
import {
    type SandboxPathPolicy,
    createSandboxPathPolicy,
    createSearchPathPolicy,
    refreshSandboxPathPolicy
} from "./path-policy";
import { type SandboxPolicies, createPolicies } from "./sandbox-policy";
import { isPowerShell, quoteWindowsArgument, resolveSandboxShell, shellBaseName, shellInvocation } from "./shell";
import type { SandboxOptions } from "./options";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MXC_VERSION = "1.0.0";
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
    wxcExecutable: string;
}

interface JobConfigInput {
    commandLine: string;
    cwd: string;
    env: string[];
    policies: SandboxPolicies;
}

const createCurrentPolicies = (context: PrepareContext): SandboxPolicies =>
    createPolicies(refreshSandboxPathPolicy(context.pathPolicy, context.workspace), context.options);

const createSearchPolicies = (context: PrepareContext): SandboxPolicies =>
    createPolicies(createSearchPathPolicy(context.pathPolicy, context.runtimeDirectory), context.options);

const hasEnvironmentKey = (env: Record<string, string | undefined>, name: string): boolean =>
    Object.keys(env).some((key) => key.toUpperCase() === name);

const buildEnvironmentEntries = (env: Record<string, string | undefined>): string[] => {
    const entries = Object.entries(env).flatMap(([key, value]) => {
        const upper = key.toUpperCase();
        const internalName = upper === MXC_CONFIG_ENV || upper === MXC_LAUNCH_ENV;

        if (typeof value === "undefined" || internalName) return [];

        if (upper === "SYSTEMROOT" || upper === "LOCALAPPDATA") return [`${upper}=${value}`];

        return [`${key}=${value}`];
    });

    if (!hasEnvironmentKey(env, "SYSTEMROOT") && typeof process.env["SystemRoot"] !== "undefined") {
        entries.push(`SYSTEMROOT=${process.env["SystemRoot"]}`);
    }

    if (!hasEnvironmentKey(env, "LOCALAPPDATA") && typeof process.env["LOCALAPPDATA"] !== "undefined") {
        entries.push(`LOCALAPPDATA=${process.env["LOCALAPPDATA"]}`);
    }

    return entries;
};

const buildCommandLine = (shell: string, command: string): string => {
    const invocation = shellInvocation(shell, command);
    const args = invocation.windowsVerbatimArguments
        ? invocation.args
        : invocation.args.map((arg) => quoteWindowsArgument(arg));

    return [quoteWindowsArgument(shell), ...args].join(" ");
};

const quotePowerShell = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const buildLaunchCommand = (shell: string, wxcExecutable: string, configPath: string): string => {
    if (shellBaseName(shell) === "cmd") {
        return `%${MXC_LAUNCH_ENV}%`;
    }

    if (isPowerShell(shell)) {
        return `& ${quotePowerShell(wxcExecutable)} --config ${quotePowerShell(configPath)}; exit $LASTEXITCODE`;
    }

    throw new Error(`Unsupported shell for the MXC sandbox: ${shell}`);
};

const buildLaunchEnvironmentValue = (wxcExecutable: string, configPath: string): string =>
    `"${wxcExecutable}" --config "${configPath}"`;

const removeJobFile = (configPath: string): void => {
    fs.rmSync(configPath, { force: true });
};

const createJobConfig = ({ commandLine, cwd, env, policies }: JobConfigInput): Record<string, unknown> => ({
    containment: "processcontainer",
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
    processContainer: {
        capabilities: policies.capabilities,
        ui: {
            desktopSystemControl: false,
            ime: false,
            isolation: "container",
            systemSettings: "none"
        }
    },
    ui: {
        clipboard: "none",
        disable: false,
        injection: false
    },
    version: MXC_VERSION
});

const createRun =
    (context: PrepareContext): MxcRuntime["run"] =>
    async (input) => {
        const configPath = path.join(context.runtimeDirectory, `job-${randomUUID()}.json`);
        const commandLine = [quoteWindowsArgument(input.executable), ...input.args.map(quoteWindowsArgument)].join(" ");

        const config = createJobConfig({
            commandLine,
            cwd: path.resolve(context.workspace, input.cwd),
            env: buildEnvironmentEntries(process.env),
            policies: createSearchPolicies(context)
        });

        try {
            fs.writeFileSync(configPath, JSON.stringify(config), "utf8");

            return await runHostProcess({
                args: ["--config", configPath],
                command: context.wxcExecutable,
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
            const commandShell = resolveSandboxShell(event.shell);
            const commandLine = buildCommandLine(commandShell, event.command);
            const config = createJobConfig({
                commandLine,
                cwd,
                env: buildEnvironmentEntries(event.env),
                policies: createCurrentPolicies(context)
            });

            fs.writeFileSync(configPath, JSON.stringify(config), "utf8");
            event.env[MXC_CONFIG_ENV] = configPath;

            if (shellBaseName(event.shell) === "cmd") {
                event.env[MXC_LAUNCH_ENV] = buildLaunchEnvironmentValue(context.wxcExecutable, configPath);
            }

            event.command = buildLaunchCommand(event.shell, context.wxcExecutable, configPath);
        } catch (error) {
            removeJobFile(configPath);

            throw error;
        }
    };

const createMxcRuntime = (workspaceInput: string, options: SandboxOptions, configDirectory: string): MxcRuntime => {
    const workspace = path.resolve(workspaceInput);
    const runtimeDirectory = createRuntimeDirectory();
    const wxcExecutable = path.join(runtimeDirectory, "wxc-exec.exe");
    const pathPolicy = ((): SandboxPathPolicy => {
        try {
            // The sandbox can write to the workspace, so run a private copy outside it.
            fs.copyFileSync(resolveWxcExecutable(), wxcExecutable);
            probeMxc(wxcExecutable);
            fs.mkdirSync(configDirectory, { recursive: true });

            return createSandboxPathPolicy(workspace, options, { configDirectory, runtimeDirectory });
        } catch (error) {
            fs.rmSync(runtimeDirectory, { force: true, recursive: true });

            throw error;
        }
    })();

    const context: PrepareContext = {
        options,
        pathPolicy,
        runtimeDirectory,
        workspace,
        wxcExecutable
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
