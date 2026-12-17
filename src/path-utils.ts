import fs from "node:fs";
import path from "node:path";

const MAX_SYMLINK_HOPS = 40;
const EXTENDED_UNC_PREFIX = "\\\\?\\UNC\\";
const EXTENDED_PREFIX = "\\\\?\\";
const DEVICE_PREFIX = "\\??\\";
const PREFIX_LENGTH = 4;
const UNC_PREFIX_LENGTH = 8;
const SYMLINK_HOP_STEP = 1;
const NO_SYMLINK_HOPS = 0;
const MISSING_PATH_CODES = new Set(["ENOENT", "ENOTDIR"]);
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/u;

const isMissingPathError = (error: unknown): boolean => {
    const isObjectError = typeof error === "object" && error !== null;

    if (!isObjectError) return false;
    if (!("code" in error)) return false;

    const { code } = error;

    return typeof code === "string" && MISSING_PATH_CODES.has(code);
};

const stripExtendedPrefix = (value: string): string => {
    if (value.startsWith(EXTENDED_UNC_PREFIX)) return `\\\\${value.slice(UNC_PREFIX_LENGTH)}`;

    if (value.startsWith(EXTENDED_PREFIX)) {
        const stripped = value.slice(PREFIX_LENGTH);

        if (WINDOWS_DRIVE_PATH.test(stripped)) return stripped;

        throw new Error(`Unsupported extended path: ${value}`);
    }

    if (value.startsWith(DEVICE_PREFIX)) throw new Error(`Unsupported device path: ${value}`);

    return value;
};

const isNamespacePath = (value: string): boolean => value.startsWith("\\\\") || value.startsWith(DEVICE_PREFIX);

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

const isPathWithin = (parent: string, target: string): boolean => {
    const relative = path.relative(path.resolve(parent).toLowerCase(), path.resolve(target).toLowerCase());

    return (
        relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
};

const resolveRealPath = (input: string): string => {
    let absolute = path.resolve(stripExtendedPrefix(input));

    for (let hops = NO_SYMLINK_HOPS; hops < MAX_SYMLINK_HOPS; hops += SYMLINK_HOP_STEP) {
        if (isNamespacePath(absolute)) throw new Error(`Unsupported network or device path: ${absolute}`);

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
            const canonical = fs.realpathSync.native(current);

            return path.join(canonical, ...tail);
        }

        const linkTarget = stripExtendedPrefix(fs.readlinkSync(current));
        absolute = path.resolve(path.dirname(current), linkTarget, ...tail);
    }

    throw new Error(`Path link depth exceeded: ${input}`);
};

export { isPathWithin, resolveRealPath };
