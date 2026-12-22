import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { readDirectoryEntries } from "./fs-utils";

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

const removeDirectory = (directory: string): boolean => {
    try {
        fs.rmSync(directory, { force: true, recursive: true });

        return true;
    } catch {
        return false;
    }
};

const isStaleRuntimeDirectory = (entry: fs.Dirent): boolean => {
    if (!entry.isDirectory() || !entry.name.startsWith(RUNTIME_DIRECTORY_PREFIX)) return false;

    const match = /^(?<pid>\d+)-/u.exec(entry.name.slice(RUNTIME_DIRECTORY_PREFIX.length));
    const pidText = match?.groups?.["pid"];

    if (typeof pidText !== "string") return false;

    const pid = Number(pidText);

    return Number.isInteger(pid) && pid >= MIN_PROCESS_ID && pid !== process.pid && !isProcessAlive(pid);
};

const cleanupStaleRuntimeDirectories = (base: string): void => {
    for (const entry of readDirectoryEntries(base)) {
        if (isStaleRuntimeDirectory(entry)) {
            removeDirectory(path.join(base, entry.name));
        }
    }
};

const createRuntimeDirectory = (base: string): string => {
    fs.mkdirSync(base, { recursive: true });
    cleanupStaleRuntimeDirectories(base);

    return fs.mkdtempSync(path.join(base, `${RUNTIME_DIRECTORY_PREFIX}${String(process.pid)}-`));
};

export { MXC_CONFIG_ENV, MXC_LAUNCH_ENV, MXC_VERSION, createRuntimeDirectory, resolveMxcExecutable };
