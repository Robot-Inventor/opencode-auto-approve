import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const COMMAND_OUTPUT_RETENTION_MS = 604_800_000;
const COMMAND_OUTPUT_CLEANUP_INTERVAL_MS = 3_600_000;
const OUTPUT_FILE_MODE = 0o600;
const DIRECTORY_MODE = 0o700;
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

    return path.join(base, "opencode");
};

const resolveShellRoot = (): string => path.join(resolveDataDirectory(), "shell");

const removeCommandOutput = (outputPath: string): void => {
    try {
        fs.rmSync(outputPath, { force: true });
    } catch {
        // The file may still be held open by a running process.
    }
};

const ensureDirectory = (directory: string): void => {
    fs.mkdirSync(directory, { recursive: true });

    if (process.platform === "win32") return;

    try {
        fs.chmodSync(directory, DIRECTORY_MODE);
    } catch {
        // Some filesystems do not support permissions.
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

    return {
        close: (): void => {
            activeOutputPaths.delete(outputPath);
            fs.closeSync(fd);
        },
        write: (chunk: Buffer): void => {
            fs.writeSync(fd, chunk);
        }
    };
};

const readDirectoryEntries = (directory: string): fs.Dirent[] | null => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return null;
    }
};

const removeStaleProjectOutputs = (directory: string, cutoffMs: number): void => {
    const entries = readDirectoryEntries(directory);

    if (entries === null) return;

    const files = entries
        .filter((entry) => entry.isFile() && OUTPUT_FILE_PATTERN.test(entry.name))
        .map((entry) => path.join(directory, entry.name))
        .filter((file) => !activeOutputPaths.has(file));

    for (const file of files) {
        try {
            if (fs.statSync(file).mtimeMs < cutoffMs) {
                removeCommandOutput(file);
            }
        } catch {
            // Files may disappear between listing and inspection.
        }
    }
};

const cleanupStaleCommandOutputs = (now: number = Date.now()): void => {
    const root = resolveShellRoot();
    const projects = readDirectoryEntries(root);

    if (projects === null) return;

    const cutoffMs = now - COMMAND_OUTPUT_RETENTION_MS;

    for (const project of projects) {
        if (project.isDirectory()) {
            removeStaleProjectOutputs(path.join(root, project.name), cutoffMs);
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
