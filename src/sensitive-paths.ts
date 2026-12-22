import { isPathWithin, relativeWithin, resolveRealPath } from "./path-utils";
import fs from "node:fs";
import path from "node:path";
import { platform } from "./platform";

const CREDENTIAL_DIRECTORY_NAMES = new Set(".aws,.kube,secrets".split(","));
const CREDENTIAL_FILE_NAMES = new Set("id_rsa,id_ecdsa,id_ed25519,id_dsa,credentials.json,auth.json".split(","));
const PROTECTED_CONFIG_NAMES = new Set(
    ".git,.claude,.codex,.agents,.opencode,opencode.json,opencode.jsonc,.mcp.json".split(",")
);

const ENV_FILE_PREFIX = ".env.";
const ENV_FILE_NAME = ".env";
const ENV_EXAMPLE_NAME = ".env.example";
const PEM_SUFFIX = ".pem";
const P12_SUFFIX = ".p12";
const GIT_DIRECTORY_NAME = ".git";
const GIT_STORE_DIRECTORY_NAMES = new Set("objects,modules,lfs,annex".split(","));
const IGNORED_SCAN_DIRECTORY_NAMES = new Set(".git,node_modules".split(","));
const SINGLE_HARD_LINK = 1;

interface WorkspaceRestrictions {
    deniedPaths: string[];
    hardLinkedPaths: string[];
    protectedPaths: string[];
    readonlyPaths: string[];
}

const credentialDeniedHomePaths = (): readonly string[] => platform.paths.credentialDeniedHomePaths();
const credentialReadonlyHomePaths = (): readonly string[] => platform.paths.credentialReadonlyHomePaths();
const protectedHomeDirectories = (): readonly string[] => platform.paths.protectedHomeDirectories();

const relativeSegments = (relative: string): string[] => relative.split(/[\\/]+/u).filter((segment) => segment !== "");

const isEnvFileName = (name: string): boolean => {
    const lower = name.toLowerCase();

    return lower === ENV_FILE_NAME || (lower.startsWith(ENV_FILE_PREFIX) && lower !== ENV_EXAMPLE_NAME);
};

const isWorkspaceCredentialName = (name: string): boolean => {
    const lower = name.toLowerCase();

    return (
        CREDENTIAL_DIRECTORY_NAMES.has(lower) ||
        CREDENTIAL_FILE_NAMES.has(lower) ||
        lower.endsWith(PEM_SUFFIX) ||
        lower.endsWith(P12_SUFFIX)
    );
};

const HOME_BLOCKED_PATHS = [...credentialDeniedHomePaths(), ...credentialReadonlyHomePaths()] as const;
const protectedHomePaths = protectedHomeDirectories();

const matchesEnvPath = (target: string): boolean =>
    relativeSegments(path.resolve(target).toLowerCase()).some((segment) => isEnvFileName(segment));

const matchesWorkspaceCredential = (target: string, workspace: string): boolean => {
    const relative = relativeWithin(workspace, target);

    return (
        relative !== null &&
        relativeSegments(relative.toLowerCase()).some((segment) => isWorkspaceCredentialName(segment))
    );
};

const isAlwaysBlockedPath = (target: string, workspace: string): boolean =>
    HOME_BLOCKED_PATHS.some((entry) => isPathWithin(entry, target)) ||
    matchesEnvPath(target) ||
    matchesWorkspaceCredential(target, workspace);

const isProtectedConfigPath = (target: string, workspace: string): boolean => {
    if (protectedHomePaths.some((directory) => isPathWithin(directory, target))) return true;

    const relative = relativeWithin(workspace, target);

    return (
        relative !== null &&
        relativeSegments(relative.toLowerCase()).some((segment) => PROTECTED_CONFIG_NAMES.has(segment))
    );
};

const readDirectoryEntries = (directory: string): fs.Dirent[] => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return [];
    }
};

const hasMultipleHardLinks = (stats: fs.Stats): boolean => stats.isFile() && stats.nlink > SINGLE_HARD_LINK;

const statEntry = (value: string): fs.Stats | null => {
    try {
        return fs.statSync(value, { throwIfNoEntry: false }) ?? null;
    } catch {
        return null;
    }
};

const collectMultiLinkPaths = (paths: readonly string[]): string[] => {
    const multiLinkPaths: string[] = [];

    const visit = (directory: string, inGitDirectory: boolean): void => {
        for (const entry of readDirectoryEntries(directory)) {
            const fullPath = path.join(directory, entry.name);

            if (entry.isDirectory()) {
                const isGitStore = inGitDirectory && GIT_STORE_DIRECTORY_NAMES.has(entry.name);

                if (!isGitStore) {
                    visit(fullPath, inGitDirectory || entry.name === GIT_DIRECTORY_NAME);
                }
            } else {
                const stats = statEntry(fullPath);

                if (stats !== null && hasMultipleHardLinks(stats)) {
                    multiLinkPaths.push(fullPath);
                }
            }
        }
    };

    for (const value of paths) {
        const stats = statEntry(value);

        if (stats !== null) {
            if (stats.isDirectory()) {
                visit(value, path.basename(value) === GIT_DIRECTORY_NAME);
            } else if (hasMultipleHardLinks(stats)) {
                multiLinkPaths.push(value);
            }
        }
    }

    return multiLinkPaths;
};

const isBroadWorkspace = (workspace: string): boolean => {
    const { homeDirectory } = platform.paths;
    let realHomeDirectory = path.resolve(homeDirectory);

    try {
        realHomeDirectory = resolveRealPath(homeDirectory);
    } catch {
        // resolveRealPath rejects namespace paths; the resolved form is the best available answer there.
    }

    return (
        isPathWithin(workspace, homeDirectory) ||
        isPathWithin(workspace, realHomeDirectory) ||
        path.dirname(workspace) === workspace
    );
};

const scanWorkspaceRestrictions = (workspaceInput: string): WorkspaceRestrictions => {
    const workspace = path.resolve(workspaceInput);
    const restrictions: WorkspaceRestrictions = {
        deniedPaths: [],
        hardLinkedPaths: [],
        protectedPaths: [],
        readonlyPaths: []
    };

    if (isBroadWorkspace(workspace)) return restrictions;

    const visit = (directory: string): void => {
        for (const entry of readDirectoryEntries(directory)) {
            const fullPath = path.join(directory, entry.name);
            const name = entry.name.toLowerCase();

            if (isWorkspaceCredentialName(name)) {
                restrictions.deniedPaths.push(fullPath);
            } else {
                if (isEnvFileName(name)) {
                    restrictions.readonlyPaths.push(fullPath);
                }

                if (PROTECTED_CONFIG_NAMES.has(name)) {
                    restrictions.protectedPaths.push(fullPath);
                }

                if (entry.isDirectory() && !IGNORED_SCAN_DIRECTORY_NAMES.has(name)) {
                    visit(fullPath);
                }
            }
        }
    };

    visit(workspace);
    restrictions.hardLinkedPaths = collectMultiLinkPaths([
        ...restrictions.deniedPaths,
        ...restrictions.protectedPaths,
        ...restrictions.readonlyPaths
    ]);

    return restrictions;
};

const findHardLinkedHomeCredentialPaths = (): string[] => collectMultiLinkPaths([...HOME_BLOCKED_PATHS]);

export {
    credentialDeniedHomePaths,
    credentialReadonlyHomePaths,
    findHardLinkedHomeCredentialPaths,
    hasMultipleHardLinks,
    isAlwaysBlockedPath,
    isProtectedConfigPath,
    protectedHomeDirectories,
    scanWorkspaceRestrictions
};
