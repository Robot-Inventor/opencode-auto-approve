import type { LaunchEnvironmentInput, Platform } from "./types";
import {
    MXC_CONFIG_ENV,
    MXC_LAUNCH_ENV,
    createRuntimeDirectory as createRuntimeDirectoryAt,
    resolveMxcExecutable
} from "../mxc";
import {
    findExecutable,
    findOnPath,
    isFile,
    isPackagedAppPath,
    isPowerShell,
    quoteWindowsArgument,
    resolveRipgrepExecutable as resolveRipgrepFile,
    shellBaseName,
    shellInvocation
} from "../shell";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { type } from "arktype";
import { windowsPaths } from "./windows-paths";

const PROBE_TIMEOUT_MS = 15_000;
const SUCCESS_EXIT_CODE = 0;
const NOT_DIRECTORY_OS_ERROR = 267;
const SUPPORTED_SANDBOX_SHELLS = ["cmd", "powershell", "pwsh"] as const;

const probeOutputSchema = type({
    "error?": "unknown",
    "probes?": {
        "baseContainerSupportsDenyPaths?": "boolean"
    },
    "tier?": "string"
});

const probeJsonSchema = type("string.json.parse");

const parseProbeOutput = (stdout: string): typeof probeOutputSchema.infer => {
    try {
        return probeOutputSchema.assert(probeJsonSchema.assert(stdout));
    } catch (error) {
        throw new Error("MXC probe returned invalid output", { cause: error });
    }
};

const probeMxc = (executable: string): void => {
    const result = spawnSync(executable, ["--probe"], {
        encoding: "utf8",
        timeout: PROBE_TIMEOUT_MS,
        windowsHide: true
    });

    if (typeof result.error !== "undefined") {
        throw new Error(`MXC probe failed: ${result.error.message}`, { cause: result.error });
    }

    if (result.status !== SUCCESS_EXIT_CODE) {
        const stderr = result.stderr.trim();
        const detail = stderr || result.stdout.trim() || `exit code ${String(result.status)}`;

        throw new Error(`MXC is not available on this Windows host: ${detail}`);
    }

    const { error: probeError, probes, tier } = parseProbeOutput(result.stdout);

    if (typeof probeError !== "undefined") {
        const detail = typeof probeError === "string" ? probeError : JSON.stringify(probeError);

        throw new Error(`MXC is not available on this Windows host: ${detail}`);
    }

    if (typeof tier === "undefined") {
        throw new Error("MXC is not available on this Windows host: processcontainer is unsupported");
    }

    if (probes?.baseContainerSupportsDenyPaths !== true) {
        throw new Error("MXC cannot enforce denied paths on this Windows host");
    }
};

const hasEnvironmentKey = (env: Record<string, string | undefined>, name: string): boolean =>
    Object.keys(env).some((key) => key.toUpperCase() === name);

const buildEnvironmentEntries = (env: Record<string, string | undefined>): string[] => {
    const entries = Object.entries(env).flatMap(([key, value]) => {
        const upper = key.toUpperCase();
        const internalName = upper === MXC_LAUNCH_ENV || upper === MXC_CONFIG_ENV;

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

const resolveSandboxShell = (shell: string): string => {
    const name = shellBaseName(shell);
    const supported = SUPPORTED_SANDBOX_SHELLS.some((candidate) => candidate === name);

    if (!supported) {
        throw new Error(`Unsupported shell for the MXC sandbox: ${shell}. Only cmd.exe and PowerShell are supported.`);
    }

    if (!isPackagedAppPath(shell)) return shell;

    if (name === "pwsh") {
        const { ProgramFiles } = process.env;

        if (typeof ProgramFiles !== "undefined") {
            const installed = path.join(ProgramFiles, "PowerShell", "7", "pwsh.exe");

            if (isFile(installed)) return installed;
        }

        const unpackaged = findOnPath("pwsh.exe", true);

        if (unpackaged !== null) return unpackaged;
    }

    if (name === "pwsh" || name === "powershell") {
        const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";
        const windowsPowerShell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

        if (isFile(windowsPowerShell)) return windowsPowerShell;
    }

    return shell;
};

const findGitBash = (): string | null => {
    const git = findOnPath("git.exe");

    if (git === null) return null;

    const bash = path.join(git, "..", "..", "bin", "bash.exe");

    return isFile(bash) ? path.resolve(bash) : null;
};

const resolveHostShell = (): string => {
    const configured = process.env["SHELL"];

    if (typeof configured !== "undefined") {
        const name = shellBaseName(configured);
        const incompatible = name === "fish" || name === "nu";

        if (!incompatible) {
            const executable = findExecutable(configured, ".exe");

            if (executable !== null) return executable;
        }
    }

    return (
        findOnPath("pwsh.exe", true) ??
        findOnPath("powershell.exe", true) ??
        findGitBash() ??
        process.env["ComSpec"] ??
        "cmd.exe"
    );
};

const buildProcessCommandLine = (shell: string, command: string): string => {
    const invocation = shellInvocation(shell, command);
    const args = invocation.windowsVerbatimArguments
        ? invocation.args
        : invocation.args.map((arg) => quoteWindowsArgument(arg));

    return [quoteWindowsArgument(shell), ...args].join(" ");
};

const quotePowerShell = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const buildLaunchCommand = (shell: string, executable: string, configPath: string): string => {
    if (shellBaseName(shell) === "cmd") {
        return `%${MXC_LAUNCH_ENV}%`;
    }

    if (isPowerShell(shell)) {
        return `& ${quotePowerShell(executable)} --config ${quotePowerShell(configPath)}; exit $LASTEXITCODE`;
    }

    throw new Error(`Unsupported shell for the MXC sandbox: ${shell}`);
};

const applyLaunchEnvironment = ({ env, shell, executable, configPath }: LaunchEnvironmentInput): void => {
    if (shellBaseName(shell) !== "cmd") return;

    env[MXC_LAUNCH_ENV] = `"${executable}" --config "${configPath}"`;
};

const windowsPlatform: Platform = {
    displayName: "Windows",
    notDirectoryErrorCodes: [NOT_DIRECTORY_OS_ERROR],
    paths: windowsPaths,
    sandbox: {
        allowMissingFilesystemPaths: true,
        buildEnvironmentEntries,
        containment: "processcontainer",
        createBackendConfig: (capabilities) => ({
            processContainer: {
                capabilities: [...capabilities],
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
            }
        }),
        createRuntimeDirectory: (): string => {
            const { LOCALAPPDATA } = process.env;
            const base = LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");

            return createRuntimeDirectoryAt(base);
        },
        executableName: "wxc-exec.exe",
        installExecutable: (source, destination): void => {
            fs.copyFileSync(source, destination);
        },
        probe: probeMxc,
        resolveExecutable: (): string => resolveMxcExecutable("Windows", "wxc-exec.exe")
    },
    shell: {
        applyLaunchEnvironment,
        buildArgvCommandLine: (executable, args): string =>
            [executable, ...args].map((arg) => quoteWindowsArgument(arg)).join(" "),
        buildLaunchCommand,
        buildProcessCommandLine,
        resolveHostShell,
        resolveRipgrepExecutable: (): string => resolveRipgrepFile("rg.exe"),
        resolveSandboxShell
    }
};

export { windowsPlatform };
