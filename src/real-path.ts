import fs from "node:fs";
import path from "node:path";

const MAX_SYMLINK_HOPS = 40;
const NO_SYMLINK_HOPS = 0;
const SYMLINK_HOP_STEP = 1;
const MISSING_PATH_CODES = new Set(["ENOENT", "ENOTDIR"]);
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/u;
const EXTENDED_UNC_PREFIX = "\\\\?\\UNC\\";
const EXTENDED_PREFIX = "\\\\?\\";
const DEVICE_PREFIX = "\\??\\";

const isMissingPathError = (error: unknown): boolean => {
    const isObjectError = typeof error === "object" && error !== null;

    if (!isObjectError || !("code" in error)) return false;

    return typeof error.code === "string" && MISSING_PATH_CODES.has(error.code);
};

const stripExtendedPrefix = (value: string): string => {
    if (value.startsWith(EXTENDED_UNC_PREFIX)) return `\\\\${value.slice(EXTENDED_UNC_PREFIX.length)}`;

    if (value.startsWith(EXTENDED_PREFIX)) {
        const stripped = value.slice(EXTENDED_PREFIX.length);

        if (WINDOWS_DRIVE_PATH.test(stripped)) return stripped;

        throw new Error(`Unsupported extended path: ${value}`);
    }

    if (value.startsWith(DEVICE_PREFIX)) throw new Error(`Unsupported device path: ${value}`);

    return value;
};

const lstatOrNull = (value: string): fs.Stats | null => {
    try {
        return fs.lstatSync(value);
    } catch (error) {
        if (isMissingPathError(error)) return null;

        throw error;
    }
};

const realPathOrNull = (value: string): string | null => {
    try {
        return fs.realpathSync.native(value);
    } catch {
        return null;
    }
};

const resolveRealPath = (input: string): string => {
    let absolute = path.resolve(stripExtendedPrefix(input));

    for (let hops = NO_SYMLINK_HOPS; hops < MAX_SYMLINK_HOPS; hops += SYMLINK_HOP_STEP) {
        if (absolute.startsWith("\\\\") || absolute.startsWith(DEVICE_PREFIX)) {
            throw new Error(`Unsupported network or device path: ${absolute}`);
        }

        const resolved = realPathOrNull(absolute);

        if (resolved !== null) return resolved;

        const tail: string[] = [];
        let current = absolute;
        let stats = lstatOrNull(current);

        while (stats === null) {
            const parent = path.dirname(current);

            if (parent === current) return absolute;

            tail.unshift(path.basename(current));
            current = parent;
            stats = lstatOrNull(current);
        }

        if (!stats.isSymbolicLink()) {
            return path.join(fs.realpathSync.native(current), ...tail);
        }

        absolute = path.resolve(path.dirname(current), stripExtendedPrefix(fs.readlinkSync(current)), ...tail);
    }

    throw new Error(`Path link depth exceeded: ${input}`);
};

export { resolveRealPath };
