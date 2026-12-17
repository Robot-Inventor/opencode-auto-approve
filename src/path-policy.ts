import {
    credentialDeniedHomePaths,
    credentialReadonlyHomePaths,
    isAlwaysBlockedPath,
    isProtectedConfigPath,
    protectedHomeDirectories,
    scanWorkspaceRestrictions
} from "./sensitive-paths";
import { isPathWithin, resolveRealPath } from "./path-utils";
import type { SandboxOptions } from "./options";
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

const WINDOWS_DRIVE_PATH_PREFIX = /^\/(?<drive>[A-Za-z]):(?:[\\/]|$)/u;
const WINDOWS_DRIVE_LETTER_PREFIX = /^\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_CYGDRIVE_PREFIX = /^\/cygdrive\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_MNT_PREFIX = /^\/mnt\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_HOME_PREFIX = "~\\";
const HOME_PREFIX = "~/";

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

const isPathWriteProtected = (policy: SandboxPathPolicy, target: string): boolean =>
    policy.writeProtectedPaths.some((protectedPath) => isPathWithin(protectedPath, target));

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
    const realWorkspace = resolveRealPath(workspace);
    const workspaceRestrictions = scanWorkspaceRestrictions(realWorkspace);
    const protectedPaths = uniquePaths([...protectedHomeDirectories(), ...workspaceRestrictions.protectedPaths]);
    const writeProtectedPaths = uniquePaths([configDirectory, ...protectedPaths]);
    const fixedRestricted = (value: string): boolean =>
        isAlwaysBlockedPath(value, realWorkspace) || isProtectedConfigPath(value, realWorkspace);

    const readwritePaths = uniquePaths([
        workspace,
        os.tmpdir(),
        ...options.readwritePaths.map((value) => path.resolve(workspace, value))
    ])
        .filter((value) => !writeProtectedPaths.some((protectedPath) => isPathWithin(protectedPath, value)))
        .filter((value) => !fixedRestricted(value));

    const readonlyPaths = uniquePaths([
        ...existingPaths([os.homedir()]),
        ...readOnlySystemPaths(),
        ...writeProtectedPaths,
        ...credentialReadonlyHomePaths(),
        ...workspaceRestrictions.readonlyPaths,
        ...options.readonlyPaths.map((value) => path.resolve(workspace, value))
    ]);

    const writableKeys = new Set(readwritePaths.map((value) => value.toLowerCase()));
    const deniedPaths = uniquePaths([
        runtimeDirectory,
        ...credentialDeniedHomePaths(),
        ...workspaceRestrictions.deniedPaths
    ]);

    return {
        deniedPaths,
        readonlyPaths: readonlyPaths.filter((value) => !writableKeys.has(value.toLowerCase())),
        readwritePaths,
        writeProtectedPaths
    };
};

const appendMissingPaths = (basePaths: readonly string[], additions: readonly string[]): string[] => {
    const seen = new Set(basePaths.map((value) => value.toLowerCase()));
    const result = [...basePaths];

    for (const addition of additions) {
        const resolved = resolveRealPath(addition);
        const key = resolved.toLowerCase();

        if (!seen.has(key)) {
            seen.add(key);
            result.push(resolved);
        }
    }

    return result;
};

const refreshSandboxPathPolicy = (policy: SandboxPathPolicy, workspaceInput: string): SandboxPathPolicy => {
    const realWorkspace = resolveRealPath(path.resolve(workspaceInput));
    const restrictions = scanWorkspaceRestrictions(realWorkspace);

    return {
        deniedPaths: appendMissingPaths(policy.deniedPaths, restrictions.deniedPaths),
        readonlyPaths: appendMissingPaths(policy.readonlyPaths, [
            ...restrictions.readonlyPaths,
            ...restrictions.protectedPaths
        ]),
        readwritePaths: policy.readwritePaths,
        writeProtectedPaths: policy.writeProtectedPaths
    };
};

const createSearchPathPolicy = (policy: SandboxPathPolicy, runtimeDirectory: string): SandboxPathPolicy => ({
    ...policy,
    deniedPaths: [resolveRealPath(runtimeDirectory)]
});

const isPathDenied = (policy: SandboxPathPolicy, target: string): boolean =>
    policy.deniedPaths.some((denied) => isPathWithin(denied, target));

const hasAllowedPathWithin = (policy: SandboxPathPolicy, target: string): boolean =>
    [...policy.readwritePaths, ...policy.readonlyPaths].some((allowed) => isPathWithin(target, allowed));

interface PathMatch {
    length: number;
    writable: boolean;
}

const isPathAllowed = (policy: SandboxPathPolicy, target: string, access: PathAccess): boolean => {
    if (isPathDenied(policy, target)) return false;
    if (access === "write" && isPathWriteProtected(policy, target)) return false;

    const candidates: PathMatch[] = [
        ...policy.readwritePaths
            .filter((allowed) => isPathWithin(allowed, target))
            .map((allowed) => ({ length: path.resolve(allowed).length, writable: true })),
        ...policy.readonlyPaths
            .filter((allowed) => isPathWithin(allowed, target))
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
    createSearchPathPolicy,
    hasAllowedPathWithin,
    isPathAllowed,
    isPathDenied,
    isPathWriteProtected,
    refreshSandboxPathPolicy,
    resolveRealPath,
    resolveRequestedPath,
    type SandboxPathPolicy
};
