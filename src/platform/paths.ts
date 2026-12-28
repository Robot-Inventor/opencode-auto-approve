import type { PathPlatform } from "./types";
import fs from "node:fs";
import { listHardLinks } from "./hard-links";
import os from "node:os";
import path from "node:path";
import { readDirectoryEntries } from "../fs-utils";
import { resolveRealPath } from "../real-path";

const HOME_DIRECTORY = os.homedir();
const HOME_PREFIX = "~/";
const WINDOWS_HOME_PREFIX = "~\\";
const COMMON_CREDENTIAL_DENIED_HOME_ENTRIES =
    ".ssh,.aws,.azure,.okta,.vault-token,.terraform.d/credentials.tfrc.json,.terraformrc,.gnupg,.git-credentials,.netrc,_netrc,.pgpass,.codex/auth.json,.claude/.credentials.json,.claude.json";

const COMMON_CREDENTIAL_READONLY_HOME_ENTRIES = ".npmrc,.kube,.docker/config.json";
const COMMON_PROTECTED_HOME_ENTRIES = ".claude,.codex";
const OPENCODE_DATABASE_NAME = /^opencode.*\.db$/iu;
const OPENCODE_DATABASE_FILE = "opencode.db";
const OPENCODE_AUTH_FILE = "auth.json";
const SQLITE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"] as const;
const IGNORED_DATABASE_OVERRIDES = new Set(["", ":memory:"]);
const GEMINI_CREDENTIAL_ENTRIES =
    "oauth_creds.json,gemini-credentials.json,mcp-oauth-tokens.json,a2a-oauth-tokens.json";

const GEMINI_TOKEN_FILE_NAME = /^mcp-oauth-tokens-.+\.json$/u;
const COPILOT_CREDENTIAL_ENTRIES = ["config.json", "providers.json", "mcp-oauth-config", "mcp-secrets"] as const;
const WINDOWS_PATH_PREFIXES = [
    /^\/(?<drive>[A-Za-z]):(?:[\\/]|$)/u,
    /^\/(?<drive>[A-Za-z])(?:\/|$)/u,
    /^\/cygdrive\/(?<drive>[A-Za-z])(?:\/|$)/u,
    /^\/mnt\/(?<drive>[A-Za-z])(?:\/|$)/u
] as const;

const splitEntries = (entries: string): string[] => entries.split(",");

const expandEntries = (entries: string, base: string): string[] =>
    splitEntries(entries).map((entry) => path.resolve(base, ...entry.split("/")));

const existingMatchingFiles = (directory: string, pattern: RegExp): string[] =>
    readDirectoryEntries(directory)
        .filter((entry) => !entry.isDirectory() && pattern.test(entry.name))
        .map((entry) => path.join(directory, entry.name));

const opencodeDatabases = (dataDirectory: string): string[] => {
    const databases = [
        path.join(dataDirectory, OPENCODE_DATABASE_FILE),
        ...existingMatchingFiles(dataDirectory, OPENCODE_DATABASE_NAME)
    ];

    const override = process.env["OPENCODE_DB"];

    if (typeof override === "string" && !IGNORED_DATABASE_OVERRIDES.has(override)) {
        databases.push(path.resolve(dataDirectory, override));
    }

    return databases;
};

const overrideDirectory = (value: string | undefined, suffix: string): string | null =>
    typeof value === "string" && value !== "" ? path.resolve(value, suffix) : null;

const geminiCredentialPaths = (homeDirectory: string): string[] => {
    const override = overrideDirectory(process.env["GEMINI_CLI_HOME"], ".gemini");
    const directories = [path.join(homeDirectory, ".gemini"), ...(override === null ? [] : [override])] as const;

    return [...new Set(directories)].flatMap((directory) => [
        ...splitEntries(GEMINI_CREDENTIAL_ENTRIES).map((entry) => path.join(directory, entry)),
        ...existingMatchingFiles(directory, GEMINI_TOKEN_FILE_NAME)
    ]);
};

const copilotCredentialPaths = (homeDirectory: string): string[] => {
    const override = overrideDirectory(process.env["COPILOT_HOME"], "");
    const directories = [path.join(homeDirectory, ".copilot"), ...(override === null ? [] : [override])] as const;

    return [...new Set(directories)].flatMap((directory) =>
        COPILOT_CREDENTIAL_ENTRIES.map((entry) => path.join(directory, entry))
    );
};

const cliCredentialPaths = (homeDirectory: string): string[] => [
    ...geminiCredentialPaths(homeDirectory),
    ...copilotCredentialPaths(homeDirectory)
];

const opencodeCredentialPaths = (dataHomes: readonly string[]): string[] =>
    dataHomes.flatMap((dataHome) => {
        const dataDirectory = path.join(dataHome, "opencode");

        return [
            path.join(dataDirectory, OPENCODE_AUTH_FILE),
            ...opencodeDatabases(dataDirectory).flatMap((database) => [
                database,
                ...SQLITE_SIDECAR_SUFFIXES.map((suffix) => `${database}${suffix}`)
            ])
        ];
    });

const canonicalizePath = (value: string): string => {
    try {
        return resolveRealPath(value);
    } catch {
        return path.resolve(value);
    }
};

const withCanonicalPaths = (paths: readonly string[], pathKey: (value: string) => string): readonly string[] => {
    const seen = new Set<string>();

    return paths
        .flatMap((value) => [value, canonicalizePath(value)])
        .filter((candidate) => {
            const key = pathKey(candidate);

            if (seen.has(key)) return false;

            seen.add(key);

            return true;
        });
};

const existingPaths = (paths: readonly string[]): string[] =>
    paths.filter((value) => value !== "" && fs.existsSync(value));

const uniqueBases = (bases: readonly string[]): string[] => [...new Set(bases)];

const resolveXdgDirectory = (name: string, fallback: string): string => {
    const configured = process.env[name];

    return configured ? path.resolve(configured) : fallback;
};

const expandHome = (value: string, windows = false): string | null => {
    if (value === "~") return HOME_DIRECTORY;

    const prefixes = windows ? [HOME_PREFIX, WINDOWS_HOME_PREFIX] : [HOME_PREFIX];

    return prefixes.some((prefix) => value.startsWith(prefix))
        ? path.join(HOME_DIRECTORY, value.slice(HOME_PREFIX.length))
        : null;
};

const linuxDefaultConfigHome = path.join(HOME_DIRECTORY, ".config");
const linuxDefaultDataHome = path.join(HOME_DIRECTORY, ".local", "share");
const linuxConfigHomes = uniqueBases([
    linuxDefaultConfigHome,
    resolveXdgDirectory("XDG_CONFIG_HOME", linuxDefaultConfigHome)
]);

const linuxDataHomes = uniqueBases([linuxDefaultDataHome, resolveXdgDirectory("XDG_DATA_HOME", linuxDefaultDataHome)]);
const linuxPathKey = (value: string): string => value;
const expandOverBases = (entries: string, bases: readonly string[]): string[] =>
    bases.flatMap((base) => expandEntries(entries, base));

const linuxCredentialDeniedHomePaths = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandOverBases("gcloud,git/credentials,gnupg,github-copilot/hosts.json", linuxConfigHomes),
        ...expandOverBases("keyrings,kwalletd", linuxDataHomes),
        ...cliCredentialPaths(HOME_DIRECTORY),
        ...opencodeCredentialPaths(linuxDataHomes)
    ],
    linuxPathKey
);

const linuxCredentialReadonlyHomePaths = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandOverBases("gh/hosts.yml", linuxConfigHomes)
    ],
    linuxPathKey
);

const linuxProtectedHomePaths = withCanonicalPaths(
    [...expandEntries(COMMON_PROTECTED_HOME_ENTRIES, HOME_DIRECTORY), ...expandOverBases("opencode", linuxConfigHomes)],
    linuxPathKey
);

const linuxPaths: PathPlatform = {
    credentialDeniedHomePaths: (): readonly string[] => linuxCredentialDeniedHomePaths,
    credentialReadonlyHomePaths: (): readonly string[] => linuxCredentialReadonlyHomePaths,
    expandHome,
    homeDirectory: HOME_DIRECTORY,
    listHardLinks: (): null => null,
    normalizeRequestedPath: (value): string => value,
    normalizeSearchPath: (value): string => value.replace(/^(?:\.\/)+/u, ""),
    pathKey: linuxPathKey,
    protectedHomeDirectories: (): readonly string[] => linuxProtectedHomePaths,
    readOnlySystemPaths: (): string[] =>
        existingPaths([
            ..."/bin,/etc,/lib,/lib64,/opt,/sbin,/usr".split(","),
            ...(process.env["PATH"] ?? "").split(path.delimiter)
        ])
};

const configuredOr = (value: string | undefined, fallback: string): string =>
    typeof value === "string" && value !== "" ? value : fallback;

const { APPDATA, LOCALAPPDATA, XDG_DATA_HOME } = process.env;
const ROAMING_APP_DATA = configuredOr(APPDATA, path.join(HOME_DIRECTORY, "AppData", "Roaming"));
const LOCAL_APP_DATA = configuredOr(LOCALAPPDATA, path.join(HOME_DIRECTORY, "AppData", "Local"));
const DEFAULT_DATA_HOME = path.join(HOME_DIRECTORY, ".local", "share");
const CONFIGURED_DATA_HOME = XDG_DATA_HOME ? path.resolve(XDG_DATA_HOME) : DEFAULT_DATA_HOME;
const DATA_HOMES = [DEFAULT_DATA_HOME, CONFIGURED_DATA_HOME] as const;
const windowsPathKey = (value: string): string => value.toLowerCase();
const CREDENTIAL_ROAMING_ENTRIES =
    "gcloud,terraform.rc,gnupg,postgresql/pgpass.conf,Microsoft/Credentials,Microsoft/Protect,Microsoft/Vault,Microsoft/Crypto";

const CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES =
    "github-copilot/hosts.json,Microsoft/Credentials,Microsoft/Vault,Microsoft/Crypto";

const windowsCredentialDeniedHomePaths = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_DENIED_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(".config/gcloud,.config/git/credentials,.config/github-copilot/hosts.json", HOME_DIRECTORY),
        ...expandEntries(CREDENTIAL_ROAMING_ENTRIES, ROAMING_APP_DATA),
        ...expandEntries(CREDENTIAL_DENIED_LOCAL_APP_DATA_ENTRIES, LOCAL_APP_DATA),
        ...cliCredentialPaths(HOME_DIRECTORY),
        ...opencodeCredentialPaths(DATA_HOMES)
    ],
    windowsPathKey
);

const windowsCredentialReadonlyHomePaths = withCanonicalPaths(
    [
        ...expandEntries(COMMON_CREDENTIAL_READONLY_HOME_ENTRIES, HOME_DIRECTORY),
        ...expandEntries(".config/gh/hosts.yml", HOME_DIRECTORY),
        ...expandEntries("GitHub CLI/hosts.yml", ROAMING_APP_DATA)
    ],
    windowsPathKey
);

const windowsProtectedHomePaths = withCanonicalPaths(
    expandEntries(`${COMMON_PROTECTED_HOME_ENTRIES},.config/opencode`, HOME_DIRECTORY),
    windowsPathKey
);

const windowsNormalizeRequestedPath = (value: string): string =>
    WINDOWS_PATH_PREFIXES.reduce(
        (current, pattern) => current.replace(pattern, (_match: string, drive: string) => `${drive.toUpperCase()}:/`),
        value
    );

const windowsReadOnlySystemPaths = (): string[] => {
    const environment = process.env;
    const pathDirectories = (environment["PATH"] ?? environment["Path"] ?? "").split(path.delimiter);
    const names = ["SystemRoot", "WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"] as const;

    return existingPaths(
        [...names.map((name) => environment[name]), ...pathDirectories].filter(
            (value): value is string => typeof value !== "undefined"
        )
    );
};

const windowsPaths: PathPlatform = {
    credentialDeniedHomePaths: (): readonly string[] => windowsCredentialDeniedHomePaths,
    credentialReadonlyHomePaths: (): readonly string[] => windowsCredentialReadonlyHomePaths,
    expandHome: (value): string | null => expandHome(value, true),
    homeDirectory: HOME_DIRECTORY,
    listHardLinks,
    normalizeRequestedPath: windowsNormalizeRequestedPath,
    normalizeSearchPath: (value): string =>
        value
            .replace(/^(?:\.[\\/])+/u, "")
            .replace(/^[\\/]+/u, "")
            .replaceAll("\\", "/"),
    pathKey: windowsPathKey,
    protectedHomeDirectories: (): readonly string[] => windowsProtectedHomePaths,
    readOnlySystemPaths: windowsReadOnlySystemPaths
};

export { linuxPaths, windowsPaths };
