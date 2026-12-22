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

const toKey = (value: string): string => platform.paths.pathKey(value);

const uniquePaths = (paths: readonly string[]): string[] => {
    const seen = new Set<string>();

    return paths
        .filter((value) => value !== "")
        .flatMap((value) => {
            const absolute = path.resolve(value);

            return [absolute, resolveRealPath(absolute)];
        })
        .filter((candidate) => {
            const key = toKey(candidate);

            if (seen.has(key)) return false;

            seen.add(key);

            return true;
        });
};

const existingPaths = (paths: readonly string[]): string[] =>
    uniquePaths(paths.filter((value) => fs.existsSync(value)));

const readOnlySystemPaths = (): string[] => existingPaths(platform.paths.readOnlySystemPaths());

const isPathWriteProtected = (policy: SandboxPathPolicy, target: string): boolean =>
    policy.writeProtectedPaths.some((protectedPath) => isPathWithin(protectedPath, target));

interface SandboxPathPolicyDirectories {
    configDirectory: string;
    runtimeDirectory: string;
}

const createSandboxPathPolicy = (
    workspaceInput: string,
    options: SandboxOptions,
    { configDirectory, runtimeDirectory }: SandboxPathPolicyDirectories
): SandboxPathPolicy => {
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
    const restrictions = scanWorkspaceRestrictions(resolveRealPath(path.resolve(workspaceInput)));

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

const isPathAllowed = (policy: SandboxPathPolicy, target: string, access: PathAccess): boolean => {
    if (isPathDenied(policy, target)) return false;
    if (access === "write" && isPathWriteProtected(policy, target)) return false;

    const matches = [
        ...policy.readwritePaths.map((allowed) => [allowed, true] as const),
        ...policy.readonlyPaths.map((allowed) => [allowed, false] as const)
    ]
        .filter(([allowed]) => isPathWithin(allowed, target))
        .sort((left, right) => path.resolve(right[0]).length - path.resolve(left[0]).length);

    const [best] = matches;

    return typeof best !== "undefined" && (access === "read" || best[1]);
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
