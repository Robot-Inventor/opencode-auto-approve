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

const WINDOWS_DRIVE_PATH_PREFIX = /^\/(?<drive>[A-Za-z]):(?:[\\/]|$)/u;
const WINDOWS_DRIVE_LETTER_PREFIX = /^\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_CYGDRIVE_PREFIX = /^\/cygdrive\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_MNT_PREFIX = /^\/mnt\/(?<drive>[A-Za-z])(?:\/|$)/u;
const WINDOWS_HOME_PREFIX = "~\\";
const HOME_PREFIX = "~/";
const LEADING_DOT_PREFIXES = /^(?:\.[\\/])+/u;
const LEADING_SLASHES = /^[\\/]+/u;

const HOME_DIRECTORY = os.homedir();
const { APPDATA, LOCALAPPDATA, XDG_DATA_HOME } = process.env;
const ROAMING_APP_DATA =
    typeof APPDATA === "string" && APPDATA !== "" ? APPDATA : path.join(HOME_DIRECTORY, "AppData", "Roaming");

const LOCAL_APP_DATA =
    typeof LOCALAPPDATA === "string" && LOCALAPPDATA !== ""
        ? LOCALAPPDATA
        : path.join(HOME_DIRECTORY, "AppData", "Local");

const DEFAULT_DATA_HOME = path.join(HOME_DIRECTORY, ".local", "share");
const CONFIGURED_DATA_HOME =
    typeof XDG_DATA_HOME === "string" && XDG_DATA_HOME !== "" ? path.resolve(XDG_DATA_HOME) : DEFAULT_DATA_HOME;

const DATA_HOMES = [DEFAULT_DATA_HOME, CONFIGURED_DATA_HOME] as const;

const pathKey = (value: string): string => value.toLowerCase();

const CREDENTIAL_DENIED_HOME_ENTRIES = [
    ...COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    path.join(".config", "gcloud"),
    path.join(".config", "git", "credentials"),
    path.join(".config", "github-copilot", "hosts.json")
] as const;

const CREDENTIAL_READONLY_HOME_ENTRIES = [
    ...COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    path.join(".config", "gh", "hosts.yml")
] as const;

const CREDENTIAL_ROAMING_ENTRIES = [
    "gcloud",
    "terraform.rc",
    "gnupg",
    path.join("postgresql", "pgpass.conf"),
    path.join("Microsoft", "Credentials"),
    path.join("Microsoft", "Protect"),
    path.join("Microsoft", "Vault"),
    path.join("Microsoft", "Crypto")
] as const;

const CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES = [
    path.join("github-copilot", "hosts.json"),
    path.join("Microsoft", "Credentials"),
    path.join("Microsoft", "Vault"),
    path.join("Microsoft", "Crypto")
] as const;

const CREDENTIAL_READONLY_ROAMING_ENTRIES = [path.join("GitHub CLI", "hosts.yml")] as const;

const PROTECTED_HOME_DIRECTORY_NAMES = [...COMMON_PROTECTED_HOME_ENTRIES, path.join(".config", "opencode")] as const;

const CREDENTIAL_DENIED_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(CREDENTIAL_ROAMING_ENTRIES, ROAMING_APP_DATA),
        ...expandEntries(CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES, LOCAL_APP_DATA),
        ...cliCredentialPaths(HOME_DIRECTORY),
        ...opencodeCredentialPaths(DATA_HOMES)
    ],
    pathKey
);

const CREDENTIAL_READONLY_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(CREDENTIAL_READONLY_ROAMING_ENTRIES, ROAMING_APP_DATA)
    ],
    pathKey
);

const PROTECTED_HOME_PATHS = withCanonicalPaths(expandEntries(PROTECTED_HOME_DIRECTORY_NAMES, HOME_DIRECTORY), pathKey);

const normalizeRequestedPath = (value: string): string =>
    value
        .replace(WINDOWS_DRIVE_PATH_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_DRIVE_LETTER_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_CYGDRIVE_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`)
        .replace(WINDOWS_MNT_PREFIX, (_match: string, drive: string) => `${drive.toUpperCase()}:/`);

const normalizeSearchPath = (value: string): string =>
    value.replace(LEADING_DOT_PREFIXES, "").replace(LEADING_SLASHES, "").replaceAll("\\", "/");

const expandHome = (value: string): string | null => {
    if (value === "~") return HOME_DIRECTORY;

    if (value.startsWith(HOME_PREFIX) || value.startsWith(WINDOWS_HOME_PREFIX)) {
        return path.join(HOME_DIRECTORY, value.slice(HOME_PREFIX.length));
    }

    return null;
};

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

const windowsPaths: PathPlatform = {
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

export { windowsPaths };
