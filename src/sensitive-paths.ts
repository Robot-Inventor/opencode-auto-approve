import { isPathWithin, relativeWithin, resolveRealPath } from "./path-utils";
import { readDirectoryEntries, statOrNull } from "./fs-utils";
import type fs from "node:fs";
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
const IGNORED_SCAN_DIRECTORY_NAMES = new Set([
    ".git",
    "node_modules",
    ".venv",
    "venv",
    ".tox",
    ".nox",
    "__pycache__",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    "bin",
    "target",
    "build",
    "dist",
    "out",
    "obj",
    "vendor",
    "deps",
    "_build",
    ".build",
    ".dart_tool",
    ".gradle",
    "pods",
    "bower_components",
    "deriveddata",
    ".terraform"
]);

const SINGLE_HARD_LINK = 1;

interface WorkspaceRestrictions {
    deniedPaths: string[];
    hardLinkedPaths: string[];
    protectedPaths: string[];
    readonlyPaths: string[];
}

const HOME_BLOCKED_PATHS = [
    ...platform.paths.credentialDeniedHomePaths(),
    ...platform.paths.credentialReadonlyHomePaths()
] as const;

const protectedHomePaths = platform.paths.protectedHomeDirectories();

const relativeSegments = (relative: string): string[] => relative.split(/[\\/]+/u);

const isEnvFileName = (name: string): boolean =>
    name === ENV_FILE_NAME || (name.startsWith(ENV_FILE_PREFIX) && name !== ENV_EXAMPLE_NAME);

const isWorkspaceCredentialName = (name: string): boolean =>
    CREDENTIAL_DIRECTORY_NAMES.has(name) ||
    CREDENTIAL_FILE_NAMES.has(name) ||
    name.endsWith(PEM_SUFFIX) ||
    name.endsWith(P12_SUFFIX);

const isProtectedConfigName = (name: string): boolean => PROTECTED_CONFIG_NAMES.has(name);

const matchesWorkspaceSegment = (target: string, workspace: string, predicate: (name: string) => boolean): boolean => {
    const relative = relativeWithin(workspace, target);

    return relative !== null && relativeSegments(relative.toLowerCase()).some(predicate);
};

const matchesEnvPath = (target: string): boolean =>
    relativeSegments(path.resolve(target).toLowerCase()).some(isEnvFileName);

const isAlwaysBlockedPath = (target: string, workspace: string): boolean =>
    HOME_BLOCKED_PATHS.some((entry) => isPathWithin(entry, target)) ||
    matchesEnvPath(target) ||
    matchesWorkspaceSegment(target, workspace, isWorkspaceCredentialName);

const isProtectedConfigPath = (target: string, workspace: string): boolean =>
    protectedHomePaths.some((directory) => isPathWithin(directory, target)) ||
    matchesWorkspaceSegment(target, workspace, isProtectedConfigName);

const hasMultipleHardLinks = (stats: fs.Stats): boolean => stats.isFile() && stats.nlink > SINGLE_HARD_LINK;

const collectMultiLinkPaths = (paths: readonly string[]): string[] => {
    const visit = (value: string, inGitDirectory: boolean): string[] => {
        const stats = statOrNull(value);

        if (stats === null) return [];

        if (!stats.isDirectory()) return hasMultipleHardLinks(stats) ? [value] : [];

        return readDirectoryEntries(value).flatMap((entry) => {
            const fullPath = path.join(value, entry.name);

            if (entry.isDirectory()) {
                const isGitStore = inGitDirectory && GIT_STORE_DIRECTORY_NAMES.has(entry.name);

                return isGitStore ? [] : visit(fullPath, inGitDirectory || entry.name === GIT_DIRECTORY_NAME);
            }

            const childStats = statOrNull(fullPath);

            return childStats !== null && hasMultipleHardLinks(childStats) ? [fullPath] : [];
        });
    };

    return paths.flatMap((value) => visit(value, path.basename(value) === GIT_DIRECTORY_NAME));
};

const realPathOrInput = (value: string): string => {
    try {
        return resolveRealPath(value);
    } catch {
        return path.resolve(value);
    }
};

const isBroadWorkspace = (workspace: string): boolean =>
    isPathWithin(workspace, platform.paths.homeDirectory) ||
    isPathWithin(workspace, realPathOrInput(platform.paths.homeDirectory)) ||
    path.dirname(workspace) === workspace;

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

                if (isProtectedConfigName(name)) {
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

const hardLinkCoverageMessage = (paths: readonly string[]): string =>
    `Blocked by sandbox: ${paths.join(", ")} can be reached through additional hard links that path-based rules cannot cover.`;

const findHardLinkedHomeCredentialPaths = (): string[] => collectMultiLinkPaths([...HOME_BLOCKED_PATHS]);

export {
    findHardLinkedHomeCredentialPaths,
    hardLinkCoverageMessage,
    hasMultipleHardLinks,
    isAlwaysBlockedPath,
    isProtectedConfigPath,
    scanWorkspaceRestrictions
};
