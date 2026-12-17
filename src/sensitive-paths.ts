import { isPathWithin, resolveRealPath } from "./path-utils";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

const PROTECTED_HOME_DIRECTORY_NAMES = [".claude", ".codex", path.join(".config", "opencode")] as const;

const CREDENTIAL_DENIED_HOME_ENTRIES = [
    ".ssh",
    ".aws",
    path.join(".config", "gcloud"),
    ".azure",
    ".okta",
    ".vault-token",
    path.join(".terraform.d", "credentials.tfrc.json"),
    ".terraformrc",
    ".gnupg",
    ".git-credentials",
    path.join(".config", "git", "credentials"),
    ".netrc",
    "_netrc",
    ".pgpass",
    path.join(".codex", "auth.json"),
    path.join(".claude", ".credentials.json"),
    ".claude.json"
] as const;

const CREDENTIAL_READONLY_HOME_ENTRIES = [
    ".npmrc",
    ".kube",
    path.join(".config", "gh", "hosts.yml"),
    path.join(".docker", "config.json")
] as const;

const CREDENTIAL_ROAMING_ENTRIES = ["gcloud", "terraform.rc", "gnupg", path.join("postgresql", "pgpass.conf")] as const;

const CREDENTIAL_READONLY_ROAMING_ENTRIES = [path.join("GitHub CLI", "hosts.yml")] as const;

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
    const relative = path.relative(path.resolve(workspace).toLowerCase(), path.resolve(target).toLowerCase());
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

const HOME_DIRECTORY = os.homedir();
const ROAMING_APP_DATA = ((): string => {
    const { APPDATA } = process.env;

    if (typeof APPDATA === "string" && APPDATA !== "") return APPDATA;

    return path.join(HOME_DIRECTORY, "AppData", "Roaming");
})();

const canonicalizeHomePath = (value: string): string => {
    try {
        return resolveRealPath(value);
    } catch {
        return path.resolve(value);
    }
};

const expandHomePaths = (entries: readonly string[], base: string): string[] =>
    entries.map((entry) => path.resolve(base, entry));

const withCanonicalPaths = (paths: readonly string[]): readonly string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    for (const value of paths) {
        for (const candidate of [value, canonicalizeHomePath(value)]) {
            const key = candidate.toLowerCase();

            if (!seen.has(key)) {
                seen.add(key);
                result.push(candidate);
            }
        }
    }

    return result;
};

const CREDENTIAL_DENIED_HOME_PATHS = withCanonicalPaths([
    ...expandHomePaths(CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
    ...expandHomePaths(CREDENTIAL_ROAMING_ENTRIES, ROAMING_APP_DATA)
]);

const CREDENTIAL_READONLY_HOME_PATHS = withCanonicalPaths([
    ...expandHomePaths(CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
    ...expandHomePaths(CREDENTIAL_READONLY_ROAMING_ENTRIES, ROAMING_APP_DATA)
]);

const PROTECTED_HOME_PATHS = withCanonicalPaths(expandHomePaths(PROTECTED_HOME_DIRECTORY_NAMES, HOME_DIRECTORY));

const HOME_BLOCKED_PATHS = [...CREDENTIAL_DENIED_HOME_PATHS, ...CREDENTIAL_READONLY_HOME_PATHS] as const;

const credentialDeniedHomePaths = (): readonly string[] => CREDENTIAL_DENIED_HOME_PATHS;

const credentialReadonlyHomePaths = (): readonly string[] => CREDENTIAL_READONLY_HOME_PATHS;

const protectedHomeDirectories = (): readonly string[] => PROTECTED_HOME_PATHS;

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
    if (PROTECTED_HOME_PATHS.some((directory) => isPathWithin(directory, target))) return true;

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

const scanWorkspaceRestrictions = (workspaceInput: string): WorkspaceRestrictions => {
    const workspace = path.resolve(workspaceInput);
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
