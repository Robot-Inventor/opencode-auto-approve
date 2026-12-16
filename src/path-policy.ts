import type { SandboxOptions } from "./options.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface SandboxPathPolicy {
    deniedPaths: string[];
    readonlyPaths: string[];
    readwritePaths: string[];
    writeProtectedPaths: string[];
}

type PathAccess = "read" | "write";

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
const WINDOWS_DRIVE_PATH_PREFIX = /^\/(?<drive>[A-Za-z]):(?:[\\/]|$)/u;
const WINDOWS_DRIVE_LETTER_PREFIX = /^\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_CYGDRIVE_PREFIX = /^\/cygdrive\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_MNT_PREFIX = /^\/mnt\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_HOME_PREFIX = "~\\";
const HOME_PREFIX = "~/";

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

const windowsPath = (value: string): string => {
    if (process.platform !== "win32") return value;

    return value
        .replace(WINDOWS_DRIVE_PATH_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_DRIVE_LETTER_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_CYGDRIVE_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_MNT_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`);
};

const resolveRequestedPath = (value: string, workspace: string): string => {
    const normalized = windowsPath(value);
    const home = os.homedir();
    const homeRelative =
        normalized.startsWith(HOME_PREFIX) ||
        (process.platform === "win32" && normalized.startsWith(WINDOWS_HOME_PREFIX));

    let expanded = normalized;

    if (normalized === "~") {
        expanded = home;
    } else if (homeRelative) {
        expanded = path.join(home, normalized.slice(HOME_PREFIX.length));
    }

    return path.resolve(workspace, expanded);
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

const uniquePaths = (paths: string[]): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    for (const value of paths) {
        if (value !== "") {
            const resolved = resolveRealPath(value);
            const key = resolved.toLowerCase();

            if (!seen.has(key)) {
                seen.add(key);
                result.push(resolved);
            }
        }
    }

    return result;
};

const existingPaths = (paths: string[]): string[] => uniquePaths(paths.filter((value) => fs.existsSync(value)));

const readOnlySystemPaths = (): string[] => {
    const environment = process.env;
    const pathDirectories = (environment["PATH"] ?? environment["Path"] ?? "").split(path.delimiter);
    const candidates = [
        environment["SystemRoot"],
        environment["WINDIR"],
        environment["ProgramFiles"],
        environment["ProgramFiles(x86)"],
        environment["ProgramData"],
        ...pathDirectories
    ].filter((value): value is string => typeof value !== "undefined");

    return existingPaths(candidates);
};

const isContained = (parent: string, child: string): boolean => {
    const relative = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());

    return (
        relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
};

const isPathWriteProtected = (policy: SandboxPathPolicy, target: string): boolean =>
    policy.writeProtectedPaths.some((protectedPath) => isContained(protectedPath, target));

interface SandboxPathPolicyDirectories {
    configDirectory: string;
    runtimeDirectory: string;
}

const createSandboxPathPolicy = (
    workspaceInput: string,
    options: SandboxOptions,
    directories: SandboxPathPolicyDirectories
): SandboxPathPolicy => {
    const { configDirectory, runtimeDirectory } = directories;
    const workspace = path.resolve(workspaceInput);
    const writeProtectedPaths = uniquePaths([configDirectory]);
    const readwritePaths = uniquePaths([
        workspace,
        os.tmpdir(),
        ...options.readwritePaths.map((value) => path.resolve(workspace, value))
    ]).filter((value) => !writeProtectedPaths.some((protectedPath) => isContained(protectedPath, value)));

    const readonlyPaths = uniquePaths([
        ...existingPaths([os.homedir()]),
        ...readOnlySystemPaths(),
        ...writeProtectedPaths,
        ...options.readonlyPaths.map((value) => path.resolve(workspace, value))
    ]);

    const writableKeys = new Set(readwritePaths.map((value) => value.toLowerCase()));

    return {
        deniedPaths: uniquePaths([runtimeDirectory]),
        readonlyPaths: readonlyPaths.filter((value) => !writableKeys.has(value.toLowerCase())),
        readwritePaths,
        writeProtectedPaths
    };
};

const isPathDenied = (policy: SandboxPathPolicy, target: string): boolean =>
    policy.deniedPaths.some((denied) => isContained(denied, target));

const hasAllowedPathWithin = (policy: SandboxPathPolicy, target: string): boolean =>
    [...policy.readwritePaths, ...policy.readonlyPaths].some((allowed) => isContained(target, allowed));

interface PathMatch {
    length: number;
    writable: boolean;
}

const isPathAllowed = (policy: SandboxPathPolicy, target: string, access: PathAccess): boolean => {
    if (isPathDenied(policy, target)) return false;
    if (access === "write" && isPathWriteProtected(policy, target)) return false;

    const candidates: PathMatch[] = [
        ...policy.readwritePaths
            .filter((allowed) => isContained(allowed, target))
            .map((allowed) => ({ length: path.resolve(allowed).length, writable: true })),
        ...policy.readonlyPaths
            .filter((allowed) => isContained(allowed, target))
            .map((allowed) => ({ length: path.resolve(allowed).length, writable: false }))
    ];

    let match: PathMatch | null = null;

    for (const candidate of candidates) {
        const moreSpecific = match === null || candidate.length > match.length;
        const sameSpecificityWritable = match !== null && candidate.length === match.length && candidate.writable;

        if (moreSpecific || sameSpecificityWritable) {
            match = candidate;
        }
    }

    if (match === null) return false;

    return access === "read" || match.writable;
};

export {
    createSandboxPathPolicy,
    hasAllowedPathWithin,
    isPathAllowed,
    isPathDenied,
    isPathWriteProtected,
    resolveRealPath,
    resolveRequestedPath,
    type SandboxPathPolicy
};
