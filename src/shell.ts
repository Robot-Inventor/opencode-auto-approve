import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

const shellBaseName = (shell: string): string => path.win32.parse(shell.replaceAll("/", "\\")).name.toLowerCase();

const isPowerShell = (shell: string): boolean => ["powershell", "pwsh"].includes(shellBaseName(shell));

const shellArgs = (shell: string, command: string): string[] => {
    if (isPowerShell(shell)) return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command];
    if (shellBaseName(shell) === "zsh") return ["+o", "nomatch", "-c", command];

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

    const escaped = value
        .replace(/(?<slashes>\\*)"/gu, '$<slashes>$<slashes>\\"')
        .replace(/(?<slashes>\\+)$/u, "$<slashes>$<slashes>");

    return `"${escaped}"`;
};

const quotePosixArgument = (value: string): string =>
    POSIX_SAFE_ARGUMENT.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

const findOnPath = (executable: string, skipPackagedApps = false): string | null => {
    const pathValue = process.env["PATH"] ?? process.env["Path"] ?? "";
    const directories = pathValue
        .split(path.delimiter)
        .filter((directory) => directory !== "" && (!skipPackagedApps || !isPackagedAppPath(directory)));

    const match = directories
        .map((directory) => path.join(directory, executable))
        .find((candidate) => isFile(candidate));

    return match ?? null;
};

const findExecutable = (file: string, extensionFallback?: string): string | null => {
    if (file.includes("/") || file.includes("\\")) {
        const candidate = path.resolve(file);

        return isFile(candidate) ? candidate : null;
    }

    return (
        findOnPath(file) ?? (typeof extensionFallback === "string" ? findOnPath(`${file}${extensionFallback}`) : null)
    );
};

const readCachedEntries = (directory: string): fs.Dirent[] | null => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return null;
    }
};

const findCachedRipgrep = (executableName: string): string | null => {
    const cacheHome = process.env["XDG_CACHE_HOME"] ?? path.join(os.homedir(), ".cache");
    const root = path.join(cacheHome, "opencode", "bin", "ripgrep");
    const entries = readCachedEntries(root);

    if (entries === null) return null;

    const candidates = entries
        .filter((entry) => entry.isDirectory() && CACHED_RIPGREP_DIRECTORY.test(entry.name))
        .flatMap((entry) => {
            const candidate = path.join(root, entry.name, executableName);

            try {
                const stats = fs.statSync(candidate);

                return stats.isFile() ? [[stats.mtimeMs, candidate] as const] : [];
            } catch {
                return [];
            }
        })
        .sort((left, right) => right[0] - left[0]);

    return candidates[0]?.[1] ?? null;
};

const resolveRipgrepExecutable = (executableName: string): string => {
    const configured = process.env["OPENCODE_RIPGREP_PATH"];

    if (typeof configured === "string" && configured !== "") {
        const candidate = path.resolve(configured);

        if (isFile(candidate)) return candidate;
    }

    const resolved = findOnPath(executableName) ?? findCachedRipgrep(executableName);

    if (resolved !== null) return resolved;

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
