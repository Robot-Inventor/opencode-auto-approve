import type { PathPlatform } from "./types";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveRealPath } from "../real-path";

const HOME_DIRECTORY = os.homedir();
const HOME_PREFIX = "~/";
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

const splitEntries = (entries: string): string[] => entries.split(",");

const expandEntries = (entries: string, base: string): string[] =>
    splitEntries(entries).map((entry) => path.resolve(base, ...entry.split("/")));

const existingMatchingFiles = (directory: string, pattern: RegExp): string[] => {
    try {
        return fs
            .readdirSync(directory, { withFileTypes: true })
            .filter((entry) => !entry.isDirectory() && pattern.test(entry.name))
            .map((entry) => path.join(directory, entry.name));
    } catch {
        return [];
    }
};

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

const geminiCredentialPaths = (homeDirectory: string): string[] => {
    const override = process.env["GEMINI_CLI_HOME"];
    const directories = [path.join(homeDirectory, ".gemini")];

    if (typeof override === "string" && override !== "") {
        directories.push(path.resolve(override, ".gemini"));
    }

    return [...new Set(directories)].flatMap((directory) => [
        ...splitEntries(GEMINI_CREDENTIAL_ENTRIES).map((entry) => path.join(directory, entry)),
        ...existingMatchingFiles(directory, GEMINI_TOKEN_FILE_NAME)
    ]);
};

const copilotCredentialPaths = (homeDirectory: string): string[] => {
    const override = process.env["COPILOT_HOME"];
    const directories = [path.join(homeDirectory, ".copilot")];

    if (typeof override === "string" && override !== "") {
        directories.push(path.resolve(override));
    }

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

    return typeof configured === "string" && configured !== "" ? path.resolve(configured) : fallback;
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
    expandHome: (value): string | null => {
        if (value === "~") return HOME_DIRECTORY;

        return value.startsWith(HOME_PREFIX) ? path.join(HOME_DIRECTORY, value.slice(HOME_PREFIX.length)) : null;
    },
    homeDirectory: HOME_DIRECTORY,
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

export {
    COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    COMMON_PROTECTED_HOME_ENTRIES,
    HOME_DIRECTORY,
    cliCredentialPaths,
    expandEntries,
    existingPaths,
    linuxPaths,
    opencodeCredentialPaths,
    withCanonicalPaths
};
