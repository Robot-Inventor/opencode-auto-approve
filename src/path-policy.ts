import {
    findHardLinkedHomeCredentialPaths,
    isAlwaysBlockedPath,
    isProtectedConfigPath,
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
    readonlyPaths: string[];
    readwritePaths: string[];
    /** Flagged files whose extra hard links could not be enumerated and verified. */
    unresolvedHardLinks: string[];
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
        .flatMap((value) => {
            if (value === "") return [];

            const absolute = path.resolve(value);

            return [absolute, resolveRealPath(absolute)];
        })
        .filter((candidate) => {
            const key = toKey(candidate);
            const isNew = !seen.has(key);

            seen.add(key);

            return isNew;
        });
};

const existingPaths = (paths: readonly string[]): string[] =>
    uniquePaths(paths.filter((value) => fs.existsSync(value)));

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
    const protectedPaths = uniquePaths([
        ...platform.paths.protectedHomeDirectories(),
        ...workspaceRestrictions.protectedPaths
    ]);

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
        ...existingPaths(platform.paths.readOnlySystemPaths()),
        ...writeProtectedPaths,
        ...platform.paths.credentialReadonlyHomePaths(),
        ...workspaceRestrictions.readonlyPaths,
        ...options.readonlyPaths.map((value) => path.resolve(workspace, value))
    ]);

    const writableKeys = new Set(readwritePaths.map(toKey));
    const deniedPaths = uniquePaths([
        runtimeDirectory,
        ...platform.paths.credentialDeniedHomePaths(),
        ...workspaceRestrictions.deniedPaths
    ]);

    return {
        deniedPaths,
        readonlyPaths: readonlyPaths.filter((value) => !writableKeys.has(toKey(value))),
        readwritePaths,
        unresolvedHardLinks: [],
        writeProtectedPaths
    };
};

const appendMissingPaths = (basePaths: readonly string[], additions: readonly string[]): string[] => {
    const seen = new Set(basePaths.map(toKey));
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

interface HardLinkResolution {
    aliasDenials: string[];
    unresolvedPaths: string[];
}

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

    const [best] = [
        ...policy.readwritePaths.map((allowed) => [allowed, true] as const),
        ...policy.readonlyPaths.map((allowed) => [allowed, false] as const)
    ]
        .filter(([allowed]) => isPathWithin(allowed, target))
        .sort((left, right) => path.resolve(right[0]).length - path.resolve(left[0]).length);

    return typeof best !== "undefined" && (access === "read" || best[1]);
};

// Hard links to a flagged file are safe when the sandbox cannot write through them. Writable links that path rules do
// not cover are denied explicitly, closing the bypass without refusing the command. Files whose links cannot be
// enumerated stay unresolved so the shell tool can refuse them.
const resolveHardLinkedPaths = (policy: SandboxPathPolicy, files: readonly string[]): HardLinkResolution => {
    const aliasDenials = new Set<string>();
    const unresolvedPaths: string[] = [];

    for (const file of files) {
        const aliases = platform.paths.listHardLinks(file);

        if (aliases === null) {
            unresolvedPaths.push(file);
        } else {
            for (const alias of aliases) {
                if (isPathAllowed(policy, alias, "write")) {
                    aliasDenials.add(alias);
                }
            }
        }
    }

    return {
        aliasDenials: [...aliasDenials],
        unresolvedPaths
    };
};

const refreshSandboxPathPolicy = (policy: SandboxPathPolicy, workspaceInput: string): SandboxPathPolicy => {
    const restrictions = scanWorkspaceRestrictions(resolveRealPath(path.resolve(workspaceInput)));
    const readonlyPaths = appendMissingPaths(policy.readonlyPaths, [
        ...restrictions.readonlyPaths,
        ...restrictions.protectedPaths
    ]);

    const deniedPaths = appendMissingPaths(policy.deniedPaths, restrictions.deniedPaths);
    const hardLinkedFiles = uniquePaths([...restrictions.hardLinkedPaths, ...findHardLinkedHomeCredentialPaths()]);
    const { aliasDenials, unresolvedPaths } = resolveHardLinkedPaths(
        { ...policy, deniedPaths, readonlyPaths },
        hardLinkedFiles
    );

    return {
        deniedPaths: appendMissingPaths(deniedPaths, aliasDenials),
        readonlyPaths,
        readwritePaths: policy.readwritePaths,
        unresolvedHardLinks: unresolvedPaths,
        writeProtectedPaths: policy.writeProtectedPaths
    };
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
