import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const MXC_CONFIG_ENV = "OPENCODE_AUTO_APPROVE_MXC_CONFIG";
const MXC_LAUNCH_ENV = "OPENCODE_AUTO_APPROVE_MXC_LAUNCH";
const MXC_VERSION = "1.0.0";
const RUNTIME_DIRECTORY_PREFIX = "opencode-auto-approve-";
const MIN_PROCESS_ID = 1;
const SIGNAL_CHECK = 0;

const resolveArch = (platformName: string): "arm64" | "x64" => {
    if (process.arch === "arm64" || process.arch === "x64") return process.arch;

    throw new Error(`MXC does not support the ${platformName} architecture: ${process.arch}`);
};

const resolveMxcExecutable = (platformName: string, fileName: string): string => {
    const require = createRequire(import.meta.url);
    const packageJson = require.resolve("@microsoft/mxc-sdk/package.json");
    const executable = path.join(path.dirname(packageJson), "bin", resolveArch(platformName), fileName);

    if (!fs.existsSync(executable)) throw new Error(`MXC executable was not found: ${executable}`);

    return executable;
};

const isProcessAlive = (pid: number): boolean => {
    try {
        process.kill(pid, SIGNAL_CHECK);

        return true;
    } catch {
        return false;
    }
};

const listEntries = (base: string): fs.Dirent[] => {
    try {
        return fs.readdirSync(base, { withFileTypes: true });
    } catch {
        return [];
    }
};

const removeDirectorySafely = (directory: string): boolean => {
    try {
        fs.rmSync(directory, { force: true, recursive: true });

        return true;
    } catch {
        return false;
    }
};

const cleanupStaleRuntimeDirectories = (base: string): void => {
    const staleDirectories = listEntries(base).flatMap((entry) => {
        if (!entry.isDirectory() || !entry.name.startsWith(RUNTIME_DIRECTORY_PREFIX)) return [];

        const match = /^(?<pid>\d+)-/u.exec(entry.name.slice(RUNTIME_DIRECTORY_PREFIX.length));
        const pidText = match?.groups?.["pid"];

        if (typeof pidText !== "string") return [];

        const pid = Number(pidText);
        const stale = Number.isInteger(pid) && pid >= MIN_PROCESS_ID && pid !== process.pid && !isProcessAlive(pid);

        return stale ? [path.join(base, entry.name)] : [];
    });

    for (const directory of staleDirectories) {
        removeDirectorySafely(directory);
    }
};

const createRuntimeDirectory = (base: string): string => {
    fs.mkdirSync(base, { recursive: true });
    cleanupStaleRuntimeDirectories(base);

    return fs.mkdtempSync(path.join(base, `${RUNTIME_DIRECTORY_PREFIX}${String(process.pid)}-`));
};

export { MXC_CONFIG_ENV, MXC_LAUNCH_ENV, MXC_VERSION, createRuntimeDirectory, resolveMxcExecutable };
