import {
    COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    COMMON_PROTECTED_HOME_ENTRIES,
    cliCredentialPaths,
    expandEntries,
    opencodeCredentialPaths
} from "./credentials";
import { existingPaths, withCanonicalPaths } from "./paths";
import type { PathPlatform } from "./types";
import os from "node:os";
import path from "node:path";

const HOME_PREFIX = "~/";
const LEADING_DOT_PREFIXES = /^(?:\.\/)+/u;
const SYSTEM_READONLY_DIRECTORIES = ["/bin", "/etc", "/lib", "/lib64", "/opt", "/sbin", "/usr"] as const;

const HOME_DIRECTORY = os.homedir();
const DEFAULT_CONFIG_HOME = path.join(HOME_DIRECTORY, ".config");
const DEFAULT_DATA_HOME = path.join(HOME_DIRECTORY, ".local", "share");

const resolveXdgDirectory = (name: string, fallback: string): string => {
    const configured = process.env[name];

    if (typeof configured === "string" && configured !== "") return path.resolve(configured);

    return fallback;
};

const uniqueBases = (bases: readonly string[]): string[] => [...new Set(bases)];

const CONFIG_HOMES = uniqueBases([DEFAULT_CONFIG_HOME, resolveXdgDirectory("XDG_CONFIG_HOME", DEFAULT_CONFIG_HOME)]);
const DATA_HOMES = uniqueBases([DEFAULT_DATA_HOME, resolveXdgDirectory("XDG_DATA_HOME", DEFAULT_DATA_HOME)]);

const pathKey = (value: string): string => value;

const CREDENTIAL_DENIED_CONFIG_ENTRIES = [
    "gcloud",
    path.join("git", "credentials"),
    "gnupg",
    path.join("github-copilot", "hosts.json")
] as const;

const CREDENTIAL_DENIED_DATA_ENTRIES = ["keyrings", "kwalletd"] as const;

const CREDENTIAL_READONLY_CONFIG_ENTRIES = [path.join("gh", "hosts.yml")] as const;

const expandOverBases = (entries: readonly string[], bases: readonly string[]): string[] =>
    bases.flatMap((base) => expandEntries(entries, base));

const CREDENTIAL_DENIED_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandOverBases(CREDENTIAL_DENIED_CONFIG_ENTRIES, CONFIG_HOMES),
        ...expandOverBases(CREDENTIAL_DENIED_DATA_ENTRIES, DATA_HOMES),
        ...cliCredentialPaths(HOME_DIRECTORY),
        ...opencodeCredentialPaths(DATA_HOMES)
    ],
    pathKey
);

const CREDENTIAL_READONLY_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandOverBases(CREDENTIAL_READONLY_CONFIG_ENTRIES, CONFIG_HOMES)
    ],
    pathKey
);

const PROTECTED_HOME_PATHS = withCanonicalPaths(
    [...expandEntries(COMMON_PROTECTED_HOME_ENTRIES, HOME_DIRECTORY), ...expandOverBases(["opencode"], CONFIG_HOMES)],
    pathKey
);

const normalizeRequestedPath = (value: string): string => value;

const normalizeSearchPath = (value: string): string => value.replace(LEADING_DOT_PREFIXES, "");

const expandHome = (value: string): string | null => {
    if (value === "~") return HOME_DIRECTORY;

    if (value.startsWith(HOME_PREFIX)) return path.join(HOME_DIRECTORY, value.slice(HOME_PREFIX.length));

    return null;
};

const readOnlySystemPaths = (): string[] => {
    const pathDirectories = (process.env["PATH"] ?? "").split(path.delimiter);

    return existingPaths([...SYSTEM_READONLY_DIRECTORIES, ...pathDirectories]);
};

const linuxPaths: PathPlatform = {
    credentialDeniedHomePaths: (): readonly string[] => CREDENTIAL_DENIED_HOME_PATHS,
    credentialReadonlyHomePaths: (): readonly string[] => CREDENTIAL_READONLY_HOME_PATHS,
    expandHome,
    homeDirectory: HOME_DIRECTORY,
    normalizeRequestedPath,
    normalizeSearchPath,
    pathKey,
    protectedHomeDirectories: (): readonly string[] => PROTECTED_HOME_PATHS,
    readOnlySystemPaths
};

export { linuxPaths };
