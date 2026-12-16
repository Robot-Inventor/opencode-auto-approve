import { MXC_CONFIG_ENV, MXC_LAUNCH_ENV, createRuntimeDirectory, probeMxc, resolveWxcExecutable } from "./mxc.js";
import { isPowerShell, quoteWindowsArgument, resolveSandboxShell, shellBaseName, shellInvocation } from "./shell.js";
import type { SandboxOptions } from "./options.js";
import fs from "node:fs";
import os from "node:os";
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

interface MxcRuntime {
    dispose(): void;
    prepare(event: ShellCreateEvent): void;
}

type NetworkPolicy =
    | {
          egress: {
              default: "allow";
          };
          ingress: {
              default: "deny";
          };
      }
    | {
          egress: {
              default: "deny";
          };
          ingress: {
              default: "deny";
          };
      };

interface SandboxPolicies {
    capabilities: string[];
    deniedPaths: string[];
    network: NetworkPolicy;
    readonlyPaths: string[];
    readwritePaths: string[];
}

interface PrepareContext {
    policies: SandboxPolicies;
    runtimeDirectory: string;
    workspace: string;
    wxcExecutable: string;
}

const uniquePaths = (paths: string[]): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    for (const value of paths) {
        if (value !== "") {
            const resolved = path.resolve(value);
            const key = resolved.toLowerCase();

            if (!seen.has(key)) {
                seen.add(key);
                result.push(resolved);
            }
        }
    }

    return result;
};

const existingPaths = (paths: string[]): string[] => uniquePaths(paths.filter((value) => fs.existsSync(value)));

const readOnlySystemPaths = (): string[] => {
    const environment = process.env;
    const pathDirectories = (environment["PATH"] ?? environment["Path"] ?? "").split(path.delimiter);
    const candidates = [
        environment["SystemRoot"],
        environment["WINDIR"],
        environment["ProgramFiles"],
        environment["ProgramFiles(x86)"],
        environment["ProgramData"],
        ...pathDirectories
    ].filter((value): value is string => typeof value !== "undefined");

    return existingPaths(candidates);
};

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

const createPolicies = (workspace: string, runtimeDirectory: string, options: SandboxOptions): SandboxPolicies => {
    const readwritePaths = uniquePaths([
        workspace,
        os.tmpdir(),
        ...options.readwritePaths.map((value) => path.resolve(workspace, value))
    ]);

    const readonlyPaths = uniquePaths([
        ...existingPaths([os.homedir()]),
        ...readOnlySystemPaths(),
        ...options.readonlyPaths.map((value) => path.resolve(workspace, value))
    ]);

    const writableKeys = new Set(readwritePaths.map((value) => value.toLowerCase()));
    const sanitizedReadonlyPaths = readonlyPaths.filter((value) => !writableKeys.has(value.toLowerCase()));
    const deniedPaths = uniquePaths([runtimeDirectory]);
    const capabilities = options.network === "allow" ? ["internetClient"] : [];
    const network: NetworkPolicy =
        options.network === "allow"
            ? {
                  egress: {
                      default: "allow"
                  },
                  ingress: {
                      default: "deny"
                  }
              }
            : {
                  egress: {
                      default: "deny"
                  },
                  ingress: {
                      default: "deny"
                  }
              };

    return {
        capabilities,
        deniedPaths,
        network,
        readonlyPaths: sanitizedReadonlyPaths,
        readwritePaths
    };
};

const removeJobFile = (configPath: string): void => {
    fs.rmSync(configPath, { force: true });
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
            const config = {
                containment: "processcontainer",
                filesystem: {
                    deniedPaths: context.policies.deniedPaths,
                    readonlyPaths: context.policies.readonlyPaths,
                    readwritePaths: context.policies.readwritePaths
                },
                lifecycle: {
                    destroyOnExit: true
                },
                network: context.policies.network,
                process: {
                    commandLine,
                    cwd,
                    env: buildEnvironmentEntries(event.env),
                    inheritDefaultEnv: true,
                    // OpenCode applies shell timeouts and moves commands to the background.
                    timeout: NO_TIMEOUT_MS
                },
                processContainer: {
                    capabilities: context.policies.capabilities,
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
            } as const;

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

const createMxcRuntime = (workspaceInput: string, options: SandboxOptions): MxcRuntime => {
    const workspace = path.resolve(workspaceInput);
    const runtimeDirectory = createRuntimeDirectory();
    const wxcExecutable = path.join(runtimeDirectory, "wxc-exec.exe");

    try {
        // The sandbox can write to the workspace, so run a private copy outside it.
        fs.copyFileSync(resolveWxcExecutable(), wxcExecutable);
        probeMxc(wxcExecutable);
    } catch (error) {
        fs.rmSync(runtimeDirectory, { force: true, recursive: true });

        throw error;
    }

    const policies = createPolicies(workspace, runtimeDirectory, options);
    const prepare = createPrepare({
        policies,
        runtimeDirectory,
        workspace,
        wxcExecutable
    });

    let disposed = false;

    const dispose = (): void => {
        if (disposed) return;

        disposed = true;
        fs.rmSync(runtimeDirectory, { force: true, recursive: true });
    };

    return {
        dispose,
        prepare
    };
};

export { createMxcRuntime };
