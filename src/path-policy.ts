import {
    credentialDeniedHomePaths,
    credentialReadonlyHomePaths,
    findHardLinkedHomeCredentialPaths,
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
import { platform } from "./platform";

interface SandboxPathPolicy {
    deniedPaths: string[];
    hardLinkedPaths: string[];
    readonlyPaths: string[];
    readwritePaths: string[];
    writeProtectedPaths: string[];
}

type PathAccess = "read" | "write";

const resolveRequestedPath = (value: string, workspace: string): string => {
    const normalized = platform.paths.normalizeRequestedPath(value);
    const expanded = platform.paths.expandHome(normalized) ?? normalized;

    return path.resolve(workspace, expanded);
};

const uniquePaths = (paths: string[]): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    const addPath = (value: string): void => {
        const key = platform.paths.pathKey(value);

        if (!seen.has(key)) {
            seen.add(key);
            result.push(value);
        }
    };

    for (const value of paths) {
        if (value !== "") {
            const absolute = path.resolve(value);

            addPath(absolute);
            addPath(resolveRealPath(absolute));
        }
    }

    return result;
};

const existingPaths = (paths: string[]): string[] => uniquePaths(paths.filter((value) => fs.existsSync(value)));

const readOnlySystemPaths = (): string[] => existingPaths(platform.paths.readOnlySystemPaths());

const toKey = (value: string): string => platform.paths.pathKey(value);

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

    const writableKeys = new Set(readwritePaths.map((value) => toKey(value)));
    const deniedPaths = uniquePaths([
        runtimeDirectory,
        ...credentialDeniedHomePaths(),
        ...workspaceRestrictions.deniedPaths
    ]);

    return {
        deniedPaths,
        hardLinkedPaths: uniquePaths([
            ...workspaceRestrictions.hardLinkedPaths,
            ...findHardLinkedHomeCredentialPaths()
        ]),
        readonlyPaths: readonlyPaths.filter((value) => !writableKeys.has(toKey(value))),
        readwritePaths,
        writeProtectedPaths
    };
};

const appendMissingPaths = (basePaths: readonly string[], additions: readonly string[]): string[] => {
    const seen = new Set(basePaths.map((value) => toKey(value)));
    const result = [...basePaths];

    for (const addition of additions) {
        const resolved = resolveRealPath(addition);
        const key = toKey(resolved);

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
        hardLinkedPaths: uniquePaths([...restrictions.hardLinkedPaths, ...findHardLinkedHomeCredentialPaths()]),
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
