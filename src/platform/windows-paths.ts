import {
    COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    COMMON_PROTECTED_HOME_ENTRIES,
    HOME_DIRECTORY,
    cliCredentialPaths,
    existingPaths,
    expandEntries,
    opencodeCredentialPaths,
    withCanonicalPaths
} from "./paths";
import type { PathPlatform } from "./types";
import path from "node:path";

const WINDOWS_PATH_PREFIXES = [
    /^\/(?<drive>[A-Za-z]):(?:[\\/]|$)/u,
    /^\/(?<drive>[A-Za-z])(?:\/|$)/u,
    /^\/cygdrive\/(?<drive>[A-Za-z])(?:\/|$)/u,
    /^\/mnt\/(?<drive>[A-Za-z])(?:\/|$)/u
] as const;

const HOME_PREFIX = "~/";
const WINDOWS_HOME_PREFIX = "~\\";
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

const CREDENTIAL_ROAMING_ENTRIES =
    "gcloud,terraform.rc,gnupg,postgresql/pgpass.conf,Microsoft/Credentials,Microsoft/Protect,Microsoft/Vault,Microsoft/Crypto";

const CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES =
    "github-copilot/hosts.json,Microsoft/Credentials,Microsoft/Vault,Microsoft/Crypto";

const CREDENTIAL_DENIED_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(".config/gcloud,.config/git/credentials,.config/github-copilot/hosts.json", HOME_DIRECTORY),
        ...expandEntries(CREDENTIAL_ROAMING_ENTRIES, ROAMING_APP_DATA),
        ...expandEntries(CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES, LOCAL_APP_DATA),
        ...cliCredentialPaths(HOME_DIRECTORY),
        ...opencodeCredentialPaths(DATA_HOMES)
    ],
    pathKey
);

const CREDENTIAL_READONLY_HOME_PATHS = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(".config/gh/hosts.yml", HOME_DIRECTORY),
        ...expandEntries("GitHub CLI/hosts.yml", ROAMING_APP_DATA)
    ],
    pathKey
);

const PROTECTED_HOME_PATHS = withCanonicalPaths(
    expandEntries(`${COMMON_PROTECTED_HOME_ENTRIES},.config/opencode`, HOME_DIRECTORY),
    pathKey
);

const normalizeRequestedPath = (value: string): string =>
    WINDOWS_PATH_PREFIXES.reduce(
        (current, pattern) => current.replace(pattern, (_match: string, drive: string) => `${drive.toUpperCase()}:/`),
        value
    );

const expandHome = (value: string): string | null => {
    if (value === "~") return HOME_DIRECTORY;

    return value.startsWith(HOME_PREFIX) || value.startsWith(WINDOWS_HOME_PREFIX)
        ? path.join(HOME_DIRECTORY, value.slice(HOME_PREFIX.length))
        : null;
};

const readOnlySystemPaths = (): string[] => {
    const environment = process.env;
    const pathDirectories = (environment["PATH"] ?? environment["Path"] ?? "").split(path.delimiter);
    const candidates = [
        ...["SystemRoot", "WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].map(
            (name) => environment[name]
        ),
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
    normalizeSearchPath: (value): string =>
        value
            .replace(/^(?:\.[\\/])+/u, "")
            .replace(/^[\\/]+/u, "")
            .replaceAll("\\", "/"),
    pathKey,
    protectedHomeDirectories: (): readonly string[] => PROTECTED_HOME_PATHS,
    readOnlySystemPaths
};

export { windowsPaths };
