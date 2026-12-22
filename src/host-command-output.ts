import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readDirectoryEntries } from "./fs-utils";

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

const resolveShellRoot = (): string => {
    const home = os.homedir();
    const configured = process.env["XDG_DATA_HOME"];
    const fallback = home ? path.join(home, ".local", "share") : os.tmpdir();
    const base = typeof configured === "string" && configured !== "" ? configured : fallback;

    return path.join(base, "opencode", "shell");
};

const removeCommandOutput = (outputPath: string): void => {
    try {
        fs.rmSync(outputPath, { force: true });
    } catch {
        // The file may still be held open by a running process.
    }
};

const createShellOutput = (projectID: string): { outputPath: string; shellID: string } => {
    const shellID = `sh_${randomUUID().replaceAll("-", "")}`;
    const directory = path.join(resolveShellRoot(), projectID);

    fs.mkdirSync(directory, { recursive: true });

    if (process.platform !== "win32") {
        try {
            fs.chmodSync(directory, DIRECTORY_MODE);
        } catch {
            // Some filesystems do not support permissions.
        }
    }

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

const isOlderThan = (file: string, cutoffMs: number): boolean => {
    try {
        return fs.statSync(file).mtimeMs < cutoffMs;
    } catch {
        return false;
    }
};

const cleanupStaleCommandOutputs = (now: number = Date.now()): void => {
    const root = resolveShellRoot();
    const cutoffMs = now - COMMAND_OUTPUT_RETENTION_MS;
    const directories = readDirectoryEntries(root)
        .filter((project) => project.isDirectory())
        .map((project) => path.join(root, project.name));

    for (const directory of directories) {
        for (const entry of readDirectoryEntries(directory)) {
            const file = path.join(directory, entry.name);
            const isStale = entry.isFile() && OUTPUT_FILE_PATTERN.test(entry.name) && !activeOutputPaths.has(file);

            if (isStale && isOlderThan(file, cutoffMs)) {
                removeCommandOutput(file);
            }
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
