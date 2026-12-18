import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NO_BACKSLASHES = 0;
const BACKSLASH_INCREMENT = 1;
const BACKSLASH_ESCAPE_MULTIPLIER = 2;
const QUOTE_ESCAPE_EXTRA = 1;
const WINDOWS_APPS_DIRECTORY = "windowsapps";
const CACHED_RIPGREP_DIRECTORY = /^\d+\.\d+\.\d+(?:-[0-9a-f]{16})?$/u;
const POSIX_SAFE_ARGUMENT = /^[A-Za-z0-9_@%+=:,./-]+$/u;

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

const quotePosixArgument = (value: string): string => {
    if (POSIX_SAFE_ARGUMENT.test(value)) return value;

    return `'${value.replaceAll("'", "'\\''")}'`;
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

const findExecutable = (file: string, extensionFallback?: string): string | null => {
    if (file.includes("/") || file.includes("\\")) {
        const candidate = path.resolve(file);

        return isFile(candidate) ? candidate : null;
    }

    const direct = findOnPath(file);

    if (direct !== null) return direct;

    return typeof extensionFallback === "string" ? findOnPath(`${file}${extensionFallback}`) : null;
};

const readCachedEntries = (directory: string): fs.Dirent[] | null => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return null;
    }
};

const cachedRipgrepCandidate = (
    root: string,
    entry: fs.Dirent,
    executableName: string
): { mtimeMs: number; path: string } | null => {
    const isCachedVersion = entry.isDirectory() && CACHED_RIPGREP_DIRECTORY.test(entry.name);

    if (!isCachedVersion) return null;

    const candidate = path.join(root, entry.name, executableName);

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

const findCachedRipgrep = (executableName: string): string | null => {
    const cacheHome = process.env["XDG_CACHE_HOME"] ?? path.join(os.homedir(), ".cache");
    const root = path.join(cacheHome, "opencode", "bin", "ripgrep");
    const entries = readCachedEntries(root);

    if (entries === null) return null;

    const candidates = entries.flatMap((entry) => {
        const candidate = cachedRipgrepCandidate(root, entry, executableName);

        return candidate === null ? [] : [candidate];
    });

    candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);

    return candidates[0]?.path ?? null;
};

const resolveRipgrepExecutable = (executableName: string): string => {
    const configured = process.env["OPENCODE_RIPGREP_PATH"];

    if (typeof configured === "string" && configured !== "") {
        const candidate = path.resolve(configured);

        if (isFile(candidate)) return candidate;
    }

    const fromPath = findOnPath(executableName);

    if (fromPath !== null) return fromPath;

    const cached = findCachedRipgrep(executableName);

    if (cached !== null) return cached;

    throw new Error(
        `ripgrep executable (${executableName}) was not found on PATH, OPENCODE_RIPGREP_PATH, or the OpenCode cache.`
    );
};

export {
    findExecutable,
    findOnPath,
    isFile,
    isPackagedAppPath,
    isPowerShell,
    quotePosixArgument,
    quoteWindowsArgument,
    resolveRipgrepExecutable,
    shellBaseName,
    shellInvocation
};
