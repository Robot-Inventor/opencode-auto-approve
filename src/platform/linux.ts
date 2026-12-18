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
    quotePosixArgument,
    resolveRipgrepExecutable as resolveRipgrepFile,
    shellBaseName,
    shellInvocation
} from "../shell";
import type { Platform } from "./types";
import fs from "node:fs";
import { linuxPaths } from "./linux-paths";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { type } from "arktype";

const LINUX_PROBE_TIMEOUT_MS = 20_000;
const BWRAP_PROBE_TIMEOUT_MS = 5_000;
const SUCCESS_EXIT_CODE = 0;
const EXECUTABLE_MODE = 0o700;
const NOT_DIRECTORY_OS_ERROR = 20;
const MIN_BWRAP_MAJOR = 0;
const MIN_BWRAP_MINOR = 11;
const MIN_BWRAP_PATCH = 0;
const MIN_BWRAP_VERSION = [MIN_BWRAP_MAJOR, MIN_BWRAP_MINOR, MIN_BWRAP_PATCH] as const;
const DEFAULT_BWRAP_PATCH = 0;
const MAX_BWRAP_VERSION_COMPONENT = 4_294_967_295;
const REALLY_MARKER = "+really";
const REALLY_MARKER_NOT_FOUND = -1;
const LEADING_DIGITS = /^\d+/u;
const BWRAP_FALLBACK_DIRECTORIES = [
    "/usr/local/sbin",
    "/usr/local/bin",
    "/usr/sbin",
    "/usr/bin",
    "/sbin",
    "/bin"
] as const;

const UNSUPPORTED_SANDBOX_SHELLS = new Set(["cmd", "nu", "powershell", "pwsh"]);
const FALLBACK_HOST_SHELLS = ["/bin/bash", "/bin/sh"] as const;

const availableBackendsSchema = type({
    backend: "string",
    "capabilities?": "string[]",
    "warnings?": "string[]"
}).array();

const jsonSchema = type("string.json.parse");

const parseAvailableBackends = (stdout: string): typeof availableBackendsSchema.infer => {
    try {
        return availableBackendsSchema.assert(jsonSchema.assert(stdout));
    } catch (error) {
        throw new Error("MXC probe returned invalid output", { cause: error });
    }
};

const isExecutableFile = (candidate: string): boolean => {
    if (!isFile(candidate)) return false;

    try {
        fs.accessSync(candidate, fs.constants.X_OK);

        return true;
    } catch {
        return false;
    }
};

const findBwrapExecutable = (): string | null => {
    const pathDirectories = (process.env["PATH"] ?? "")
        .split(path.delimiter)
        .filter((directory) => directory !== "" && path.isAbsolute(directory));

    for (const directory of [...pathDirectories, ...BWRAP_FALLBACK_DIRECTORIES]) {
        const candidate = path.join(directory, "bwrap");

        if (isExecutableFile(candidate)) return candidate;
    }

    return null;
};

const parseBwrapVersion = (stdout: string): readonly [number, number, number] | null => {
    const [packageName, versionToken] = stdout.trim().split(/\s+/u);

    if (typeof packageName !== "string" || typeof versionToken !== "string") return null;
    if (packageName.toLowerCase() !== "bubblewrap") return null;

    const markerIndex = versionToken.lastIndexOf(REALLY_MARKER);
    const effectiveToken =
        markerIndex === REALLY_MARKER_NOT_FOUND ? versionToken : versionToken.slice(markerIndex + REALLY_MARKER.length);

    const components: number[] = [];

    for (const part of effectiveToken.split(".")) {
        const digits = LEADING_DIGITS.exec(part)?.[0];

        if (typeof digits === "undefined") return null;

        const value = Number(digits);

        if (!Number.isInteger(value) || value > MAX_BWRAP_VERSION_COMPONENT) return null;

        components.push(value);
    }

    const [major, minor, patch] = components;

    if (typeof major === "undefined") return null;

    return [major, minor ?? DEFAULT_BWRAP_PATCH, patch ?? DEFAULT_BWRAP_PATCH];
};

const isSupportedBwrapVersion = (version: readonly [number, number, number]): boolean => {
    const [major, minor, patch] = version;
    const [minimumMajor, minimumMinor, minimumPatch] = MIN_BWRAP_VERSION;

    if (major !== minimumMajor) return major > minimumMajor;
    if (minor !== minimumMinor) return minor > minimumMinor;

    return patch >= minimumPatch;
};

const probeBwrapVersion = (): void => {
    const bwrap = findBwrapExecutable();

    if (bwrap === null) {
        throw new Error(
            "Bubblewrap (bwrap) is not available on this Linux host: bwrap was not found on PATH or in standard system directories"
        );
    }

    const result = spawnSync(bwrap, ["--version"], {
        encoding: "utf8",
        timeout: BWRAP_PROBE_TIMEOUT_MS
    });

    if (typeof result.error !== "undefined") {
        throw new Error(`Bubblewrap probe failed: ${result.error.message}`, { cause: result.error });
    }

    if (result.status !== SUCCESS_EXIT_CODE) {
        const stderr = result.stderr.trim();
        const detail = stderr || result.stdout.trim() || `exit code ${String(result.status)}`;

        throw new Error(`Bubblewrap (bwrap) is not available on this Linux host: ${detail}`);
    }

    const version = parseBwrapVersion(result.stdout);

    if (version === null) {
        const output = result.stdout.trim() || "empty output";

        throw new Error(`Could not determine the Bubblewrap (bwrap) version: ${output}`);
    }

    if (!isSupportedBwrapVersion(version)) {
        throw new Error(
            `Bubblewrap (bwrap) ${version.join(".")} is too old: ${MIN_BWRAP_VERSION.join(".")} or newer is required`
        );
    }
};

const probeLxc = (executable: string, network: "allow" | "deny"): void => {
    const result = spawnSync(executable, ["--available-backends"], {
        encoding: "utf8",
        timeout: LINUX_PROBE_TIMEOUT_MS
    });

    if (typeof result.error !== "undefined") {
        throw new Error(`MXC probe failed: ${result.error.message}`, { cause: result.error });
    }

    if (result.status !== SUCCESS_EXIT_CODE) {
        const stderr = result.stderr.trim();
        const detail = stderr || result.stdout.trim() || `exit code ${String(result.status)}`;

        throw new Error(`MXC is not available on this Linux host: ${detail}`);
    }

    const backends = parseAvailableBackends(result.stdout);
    const bubblewrap = backends.find((entry) => entry.backend === "bubblewrap");

    if (typeof bubblewrap === "undefined") {
        const warnings = backends.flatMap((entry) => entry.warnings ?? []);
        const detail = warnings.join("; ") || "bubblewrap is unavailable";

        throw new Error(`MXC is not available on this Linux host: ${detail}`);
    }

    probeBwrapVersion();

    if (network === "deny") return;

    const capabilities = bubblewrap.capabilities ?? [];

    if (!capabilities.includes("proxyEnforcement")) {
        const warnings = bubblewrap.warnings ?? [];
        const detail =
            warnings.join("; ") ||
            "network egress enforcement requires slirp4netns, iptables, iproute2, util-linux, and namespace support";

        throw new Error(`MXC cannot allow network access in the Bubblewrap sandbox on this Linux host: ${detail}`);
    }
};

const buildEnvironmentEntries = (env: Record<string, string | undefined>): string[] =>
    Object.entries(env).flatMap(([key, value]) => {
        const internalName = key === MXC_CONFIG_ENV || key === MXC_LAUNCH_ENV;

        if (typeof value === "undefined" || internalName) return [];

        return [`${key}=${value}`];
    });

const resolveSandboxShell = (shell: string): string => {
    const name = shellBaseName(shell);

    if (name === "" || UNSUPPORTED_SANDBOX_SHELLS.has(name)) {
        throw new Error(`Unsupported shell for the MXC sandbox: ${shell}`);
    }

    return shell;
};

const resolveHostShell = (): string => {
    const configured = process.env["SHELL"];

    if (typeof configured === "string" && configured !== "") {
        const executable = findExecutable(configured);

        if (executable !== null) return executable;
    }

    for (const candidate of FALLBACK_HOST_SHELLS) {
        if (isFile(candidate)) return candidate;
    }

    return findOnPath("bash") ?? findOnPath("sh") ?? "/bin/sh";
};

const buildProcessCommandLine = (shell: string, command: string): string =>
    [shell, ...shellInvocation(shell, command).args].map((argument) => quotePosixArgument(argument)).join(" ");

const buildLaunchCommand = (_shell: string, executable: string, configPath: string): string =>
    `exec ${quotePosixArgument(executable)} --config ${quotePosixArgument(configPath)}`;

const linuxPlatform: Platform = {
    displayName: "Linux",
    notDirectoryErrorCodes: [NOT_DIRECTORY_OS_ERROR],
    paths: linuxPaths,
    sandbox: {
        allowMissingFilesystemPaths: false,
        buildEnvironmentEntries,
        containment: "bubblewrap",
        createBackendConfig: () => ({}),
        createRuntimeDirectory: (): string => {
            const { XDG_RUNTIME_DIR } = process.env;
            const base = typeof XDG_RUNTIME_DIR === "string" && XDG_RUNTIME_DIR !== "" ? XDG_RUNTIME_DIR : os.tmpdir();

            return createRuntimeDirectoryAt(base);
        },
        executableName: "lxc-exec",
        installExecutable: (source, destination): void => {
            fs.copyFileSync(source, destination);
            fs.chmodSync(destination, EXECUTABLE_MODE);
        },
        probe: probeLxc,
        resolveExecutable: (): string => resolveMxcExecutable("Linux", "lxc-exec")
    },
    shell: {
        buildArgvCommandLine: (executable, args): string =>
            [executable, ...args].map((argument) => quotePosixArgument(argument)).join(" "),
        buildLaunchCommand,
        buildProcessCommandLine,
        resolveHostShell,
        resolveRipgrepExecutable: (): string => resolveRipgrepFile("rg"),
        resolveSandboxShell
    }
};

export { linuxPlatform };
