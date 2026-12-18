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
    if (process.arch === "arm64") return "arm64";
    if (process.arch === "x64") return "x64";

    throw new Error(`MXC does not support the ${platformName} architecture: ${process.arch}`);
};

const resolveMxcExecutable = (platformName: string, fileName: string): string => {
    const arch = resolveArch(platformName);
    const require = createRequire(import.meta.url);
    const packageJson = require.resolve("@microsoft/mxc-sdk/package.json");
    const executable = path.join(path.dirname(packageJson), "bin", arch, fileName);

    if (!fs.existsSync(executable)) {
        throw new Error(`MXC executable was not found: ${executable}`);
    }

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
    const entries = listEntries(base);

    for (const entry of entries) {
        const isRuntimeDirectory = entry.isDirectory() && entry.name.startsWith(RUNTIME_DIRECTORY_PREFIX);

        if (isRuntimeDirectory) {
            const remainder = entry.name.slice(RUNTIME_DIRECTORY_PREFIX.length);
            const match = /^(?<pid>\d+)-/u.exec(remainder);
            const pidText = match?.groups?.["pid"];
            const validText = typeof pidText === "string";
            const pid = validText ? Number(pidText) : Number.NaN;
            const numericPid = Number.isInteger(pid) && pid >= MIN_PROCESS_ID;
            const validPid = validText && numericPid;
            const active = validPid && (pid === process.pid || isProcessAlive(pid));
            const stale = validPid && !active;

            if (stale) {
                removeDirectorySafely(path.join(base, entry.name));
            }
        }
    }
};

const createRuntimeDirectory = (base: string): string => {
    fs.mkdirSync(base, { recursive: true });
    cleanupStaleRuntimeDirectories(base);

    return fs.mkdtempSync(path.join(base, `${RUNTIME_DIRECTORY_PREFIX}${String(process.pid)}-`));
};

export { MXC_CONFIG_ENV, MXC_LAUNCH_ENV, MXC_VERSION, createRuntimeDirectory, resolveMxcExecutable };
