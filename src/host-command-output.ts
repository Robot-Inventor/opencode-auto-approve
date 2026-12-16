import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;
const COMMAND_OUTPUT_RETENTION_MS =
    DAYS_PER_WEEK * HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;

const COMMAND_OUTPUT_CLEANUP_INTERVAL_MS = MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const OUTPUT_FILE_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
const DATA_DIRECTORY = "opencode";
const SHELL_DIRECTORY = "shell";
const OUTPUT_FILE_SUFFIX = "-unsandboxed.out";
const OUTPUT_FILE_PATTERN = /^sh_[0-9a-f]{12}.*-unsandboxed\.out$/u;

const activeOutputPaths = new Set<string>();

interface CommandOutputWriter {
    close(): void;
    write(chunk: Buffer): void;
}

const resolveDataDirectory = (): string => {
    const home = os.homedir();
    const configured = process.env["XDG_DATA_HOME"];
    const fallback = home ? path.join(home, ".local", "share") : os.tmpdir();
    const base = typeof configured === "string" && configured !== "" ? configured : fallback;

    return path.join(base, DATA_DIRECTORY);
};

const resolveShellRoot = (): string => path.join(resolveDataDirectory(), SHELL_DIRECTORY);

const removeCommandOutput = (outputPath: string): void => {
    try {
        fs.rmSync(outputPath, { force: true });
    } catch {
        // Removal is best effort because a running process may still hold the file.
    }
};

const ensureDirectory = (directory: string): void => {
    fs.mkdirSync(directory, { recursive: true });

    if (process.platform === "win32") return;

    try {
        fs.chmodSync(directory, DIRECTORY_MODE);
    } catch {
        // Directory permissions are best effort when the filesystem does not support them.
    }
};

const createShellOutput = (projectID: string): { outputPath: string; shellID: string } => {
    const shellID = `sh_${randomUUID().replaceAll("-", "")}`;
    const directory = path.join(resolveShellRoot(), projectID);

    ensureDirectory(directory);

    return {
        outputPath: path.join(directory, `${shellID}${OUTPUT_FILE_SUFFIX}`),
        shellID
    };
};

const openCommandOutput = (outputPath: string): CommandOutputWriter => {
    const fd = fs.openSync(outputPath, "w", OUTPUT_FILE_MODE);

    activeOutputPaths.add(outputPath);

    const write = (chunk: Buffer): void => {
        fs.writeSync(fd, chunk);
    };

    const close = (): void => {
        activeOutputPaths.delete(outputPath);
        fs.closeSync(fd);
    };

    return {
        close,
        write
    };
};

const readDirectoryEntries = (directory: string): fs.Dirent[] | null => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return null;
    }
};

const removeStaleFile = (file: string, cutoffMs: number): void => {
    try {
        if (fs.statSync(file).mtimeMs < cutoffMs) {
            removeCommandOutput(file);
        }
    } catch {
        // Ignore files that disappear or cannot be inspected.
    }
};

const removeStaleProjectOutputs = (directory: string, cutoffMs: number): void => {
    const entries = readDirectoryEntries(directory);

    if (entries === null) return;

    for (const entry of entries) {
        if (entry.isFile() && OUTPUT_FILE_PATTERN.test(entry.name)) {
            const file = path.join(directory, entry.name);

            if (!activeOutputPaths.has(file)) {
                removeStaleFile(file, cutoffMs);
            }
        }
    }
};

const cleanupStaleCommandOutputs = (now: number = Date.now()): void => {
    const projects = readDirectoryEntries(resolveShellRoot());

    if (projects === null) return;

    const cutoffMs = now - COMMAND_OUTPUT_RETENTION_MS;

    for (const project of projects) {
        if (project.isDirectory()) {
            removeStaleProjectOutputs(path.join(resolveShellRoot(), project.name), cutoffMs);
        }
    }
};

export {
    COMMAND_OUTPUT_CLEANUP_INTERVAL_MS,
    cleanupStaleCommandOutputs,
    createShellOutput,
    openCommandOutput,
    removeCommandOutput,
    type CommandOutputWriter
};
