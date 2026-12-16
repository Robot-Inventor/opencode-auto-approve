import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NO_BACKSLASHES = 0;
const BACKSLASH_INCREMENT = 1;
const BACKSLASH_ESCAPE_MULTIPLIER = 2;
const QUOTE_ESCAPE_EXTRA = 1;
const WINDOWS_APPS_DIRECTORY = "windowsapps";
const SUPPORTED_SANDBOX_SHELLS = ["cmd", "powershell", "pwsh"] as const;
const CACHED_RIPGREP_DIRECTORY = /^\d+\.\d+\.\d+(?:-[0-9a-f]{16})?$/u;
const CACHED_RIPGREP_NAME = "rg.exe";

const isAccessDenied = (error: unknown): boolean =>
    typeof error === "object" && error !== null && "code" in error && error.code === "EACCES";

const isPackagedAppPath = (value: string): boolean =>
    value.toLowerCase().replaceAll("/", "\\").split("\\").includes(WINDOWS_APPS_DIRECTORY);

const isFile = (candidate: string): boolean => {
    try {
        return fs.statSync(candidate).isFile();
    } catch (error) {
        return isAccessDenied(error) && isPackagedAppPath(candidate);
    }
};

const shellBaseName = (shell: string): string => {
    const normalized = shell.replaceAll("/", "\\");

    return path.win32.parse(normalized).name.toLowerCase();
};

const isPowerShell = (shell: string): boolean => {
    const name = shellBaseName(shell);

    return name === "powershell" || name === "pwsh";
};

const shellArgs = (shell: string, command: string): string[] => {
    const name = shellBaseName(shell);

    if (isPowerShell(shell)) return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command];

    if (name === "zsh") return ["+o", "nomatch", "-c", command];

    return ["-c", command];
};

interface ShellInvocation {
    args: string[];
    windowsVerbatimArguments: boolean;
}

const shellInvocation = (shell: string, command: string): ShellInvocation => {
    if (shellBaseName(shell) === "cmd") {
        return {
            args: ["/d", "/s", "/c", `"${command}"`],
            windowsVerbatimArguments: true
        };
    }

    return {
        args: shellArgs(shell, command),
        windowsVerbatimArguments: false
    };
};

const quoteWindowsArgument = (value: string): string => {
    if (value !== "" && !/[\s"]/u.test(value)) return value;

    let result = '"';
    let backslashes = NO_BACKSLASHES;

    for (const character of value) {
        if (character === "\\") {
            backslashes += BACKSLASH_INCREMENT;
        } else if (character === '"') {
            result += `${"\\".repeat(backslashes * BACKSLASH_ESCAPE_MULTIPLIER + QUOTE_ESCAPE_EXTRA)}"`;
            backslashes = NO_BACKSLASHES;
        } else {
            result += "\\".repeat(backslashes) + character;
            backslashes = NO_BACKSLASHES;
        }
    }

    return `${result}${"\\".repeat(backslashes * BACKSLASH_ESCAPE_MULTIPLIER)}"`;
};

const findOnPath = (executable: string, skipPackagedApps = false): string | null => {
    const pathValue = process.env["PATH"] ?? process.env["Path"] ?? "";
    const directories = pathValue
        .split(path.delimiter)
        .filter((directory) => directory !== "" && (!skipPackagedApps || !isPackagedAppPath(directory)));

    const candidates = directories.map((directory) => path.join(directory, executable));
    const match = candidates.find((candidate) => isFile(candidate));

    return match ?? null;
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

const resolveExecutable = (file: string): string | null => {
    if (file.includes("/") || file.includes("\\")) {
        const candidate = path.resolve(file);

        return isFile(candidate) ? candidate : null;
    }

    return findOnPath(file) ?? findOnPath(`${file}.exe`);
};

const readCachedEntries = (directory: string): fs.Dirent[] | null => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return null;
    }
};

const cachedRipgrepCandidate = (root: string, entry: fs.Dirent): { mtimeMs: number; path: string } | null => {
    const isCachedVersion = entry.isDirectory() && CACHED_RIPGREP_DIRECTORY.test(entry.name);

    if (!isCachedVersion) return null;

    const candidate = path.join(root, entry.name, CACHED_RIPGREP_NAME);

    try {
        const stats = fs.statSync(candidate);

        return stats.isFile()
            ? {
                  mtimeMs: stats.mtimeMs,
                  path: candidate
              }
            : null;
    } catch {
        return null;
    }
};

const findCachedRipgrep = (): string | null => {
    const cacheHome = process.env["XDG_CACHE_HOME"] ?? path.join(os.homedir(), ".cache");
    const root = path.join(cacheHome, "opencode", "bin", "ripgrep");
    const entries = readCachedEntries(root);

    if (entries === null) return null;

    const candidates = entries.flatMap((entry) => {
        const candidate = cachedRipgrepCandidate(root, entry);

        return candidate === null ? [] : [candidate];
    });

    candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);

    return candidates[0]?.path ?? null;
};

const resolveRipgrepExecutable = (): string => {
    const configured = process.env["OPENCODE_RIPGREP_PATH"];

    if (typeof configured === "string" && configured !== "") {
        const candidate = path.resolve(configured);

        if (isFile(candidate)) return candidate;
    }

    const fromPath = findOnPath("rg.exe");

    if (fromPath !== null) return fromPath;

    const cached = findCachedRipgrep();

    if (cached !== null) return cached;

    throw new Error("ripgrep executable (rg.exe) was not found on PATH, OPENCODE_RIPGREP_PATH, or the OpenCode cache.");
};

const resolveHostShell = (): string => {
    const configured = process.env["SHELL"];

    if (typeof configured !== "undefined") {
        const name = shellBaseName(configured);
        const incompatible = name === "fish" || name === "nu";

        if (!incompatible) {
            const executable = resolveExecutable(configured);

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

export {
    isPowerShell,
    quoteWindowsArgument,
    resolveHostShell,
    resolveRipgrepExecutable,
    resolveSandboxShell,
    shellBaseName,
    shellInvocation
};
