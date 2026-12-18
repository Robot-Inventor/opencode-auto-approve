import { isPathWithin, resolveRealPath } from "./path-utils";
import fs from "node:fs";
import path from "node:path";
import { platform } from "./platform";

const CREDENTIAL_DIRECTORY_NAMES = new Set([".aws", ".kube", "secrets"]);

const CREDENTIAL_FILE_NAMES = new Set(["id_rsa", "id_ecdsa", "id_ed25519", "id_dsa", "credentials.json", "auth.json"]);

const PROTECTED_CONFIG_NAMES = new Set([
    ".git",
    ".claude",
    ".codex",
    ".agents",
    ".opencode",
    "opencode.json",
    "opencode.jsonc",
    ".mcp.json"
]);

const ENV_FILE_PREFIX = ".env.";
const ENV_FILE_NAME = ".env";
const ENV_EXAMPLE_NAME = ".env.example";
const PEM_SUFFIX = ".pem";
const P12_SUFFIX = ".p12";
const GIT_DIRECTORY_NAME = ".git";
const NODE_MODULES_DIRECTORY_NAME = "node_modules";
const IGNORED_SCAN_DIRECTORY_NAMES = new Set([GIT_DIRECTORY_NAME, NODE_MODULES_DIRECTORY_NAME]);

interface WorkspaceRestrictions {
    deniedPaths: string[];
    protectedPaths: string[];
    readonlyPaths: string[];
}

interface BlockedPathPair {
    realWorkspace: string;
    requested: string;
    resolved: string;
    workspace: string;
}

const relativeWithin = (workspace: string, target: string): string | null => {
    const relative = path.relative(
        platform.paths.pathKey(path.resolve(workspace)),
        platform.paths.pathKey(path.resolve(target))
    );

    const isOutside = relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

    return isOutside ? null : relative;
};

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

const HOME_BLOCKED_PATHS = [
    ...platform.paths.credentialDeniedHomePaths(),
    ...platform.paths.credentialReadonlyHomePaths()
] as const;

const protectedHomePaths = platform.paths.protectedHomeDirectories();

const credentialDeniedHomePaths = (): readonly string[] => platform.paths.credentialDeniedHomePaths();

const credentialReadonlyHomePaths = (): readonly string[] => platform.paths.credentialReadonlyHomePaths();

const protectedHomeDirectories = (): readonly string[] => platform.paths.protectedHomeDirectories();

const matchesEnvPath = (target: string): boolean =>
    relativeSegments(path.resolve(target).toLowerCase()).some((segment) => isEnvFileName(segment));

const matchesWorkspaceCredential = (target: string, workspace: string): boolean => {
    const relative = relativeWithin(workspace, target);

    if (relative === null) return false;

    return relativeSegments(relative.toLowerCase()).some((segment) => isWorkspaceCredentialName(segment));
};

const isAlwaysBlockedPath = (target: string, workspace: string): boolean => {
    if (HOME_BLOCKED_PATHS.some((entry) => isPathWithin(entry, target))) return true;
    if (matchesEnvPath(target)) return true;

    return matchesWorkspaceCredential(target, workspace);
};

const isAlwaysBlockedPathPair = ({ realWorkspace, requested, resolved, workspace }: BlockedPathPair): boolean =>
    isAlwaysBlockedPath(requested, workspace) || isAlwaysBlockedPath(resolved, realWorkspace);

const isProtectedConfigPath = (target: string, workspace: string): boolean => {
    if (protectedHomePaths.some((directory) => isPathWithin(directory, target))) return true;

    const relative = relativeWithin(workspace, target);

    if (relative === null) return false;

    return relativeSegments(relative.toLowerCase()).some((segment) => PROTECTED_CONFIG_NAMES.has(segment));
};

const readDirectoryEntries = (directory: string): fs.Dirent[] => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return [];
    }
};

// Walking a workspace that contains the home directory (the home itself, an ancestor such
// as "C:\Users", or a volume root) can traverse hundreds of thousands of files
// synchronously and stall the server's event loop, so the scan is skipped there. Such
// workspaces rely on the static home protections and the per-request name checks instead.
const isBroadWorkspace = (workspace: string): boolean => {
    const { homeDirectory } = platform.paths;
    let realHomeDirectory = path.resolve(homeDirectory);

    try {
        realHomeDirectory = resolveRealPath(homeDirectory);
    } catch {
        // resolveRealPath rejects namespace paths (UNC, \\?\); the resolved form is the best available answer there.
    }

    return (
        isPathWithin(workspace, homeDirectory) ||
        isPathWithin(workspace, realHomeDirectory) ||
        path.dirname(workspace) === workspace
    );
};

const scanWorkspaceRestrictions = (workspaceInput: string): WorkspaceRestrictions => {
    const workspace = path.resolve(workspaceInput);

    if (isBroadWorkspace(workspace)) {
        return {
            deniedPaths: [],
            protectedPaths: [],
            readonlyPaths: []
        };
    }

    const restrictions: WorkspaceRestrictions = {
        deniedPaths: [],
        protectedPaths: [],
        readonlyPaths: []
    };

    const visit = (directory: string): void => {
        for (const entry of readDirectoryEntries(directory)) {
            const fullPath = path.join(directory, entry.name);
            const name = entry.name.toLowerCase();

            if (entry.isDirectory()) {
                if (isWorkspaceCredentialName(name)) {
                    restrictions.deniedPaths.push(fullPath);
                } else {
                    if (isEnvFileName(name)) {
                        restrictions.readonlyPaths.push(fullPath);
                    }

                    if (PROTECTED_CONFIG_NAMES.has(name)) {
                        restrictions.protectedPaths.push(fullPath);
                    }

                    if (!IGNORED_SCAN_DIRECTORY_NAMES.has(name)) {
                        visit(fullPath);
                    }
                }
            } else if (isWorkspaceCredentialName(name)) {
                restrictions.deniedPaths.push(fullPath);
            } else {
                if (isEnvFileName(name)) {
                    restrictions.readonlyPaths.push(fullPath);
                }

                if (PROTECTED_CONFIG_NAMES.has(name)) {
                    restrictions.protectedPaths.push(fullPath);
                }
            }
        }
    };

    visit(workspace);

    return restrictions;
};

export {
    credentialDeniedHomePaths,
    credentialReadonlyHomePaths,
    isAlwaysBlockedPath,
    isAlwaysBlockedPathPair,
    isProtectedConfigPath,
    protectedHomeDirectories,
    scanWorkspaceRestrictions
};
