import fs from "node:fs";
import path from "node:path";

const COMMON_CREDENTIAL_DENIED_HOME_ENTRIES = [
    ".ssh",
    ".aws",
    ".azure",
    ".okta",
    ".vault-token",
    path.join(".terraform.d", "credentials.tfrc.json"),
    ".terraformrc",
    ".gnupg",
    ".git-credentials",
    ".netrc",
    "_netrc",
    ".pgpass",
    path.join(".codex", "auth.json"),
    path.join(".claude", ".credentials.json"),
    ".claude.json"
] as const;

const COMMON_CREDENTIAL_READONLY_HOME_ENTRIES = [".npmrc", ".kube", path.join(".docker", "config.json")] as const;

const COMMON_PROTECTED_HOME_ENTRIES = [".claude", ".codex"] as const;

const OPENCODE_DATA_DIRECTORY = "opencode";
const OPENCODE_AUTH_FILE = "auth.json";
const OPENCODE_DATABASE_FILE = "opencode.db";
const OPENCODE_DATABASE_NAME = /^opencode.*\.db$/iu;
const SQLITE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"] as const;
const IGNORED_DATABASE_OVERRIDES = new Set(["", ":memory:"]);

const GEMINI_DIRECTORY = ".gemini";
const COPILOT_DIRECTORY = ".copilot";
const GEMINI_CREDENTIAL_ENTRIES = [
    "oauth_creds.json",
    "gemini-credentials.json",
    "mcp-oauth-tokens.json",
    "a2a-oauth-tokens.json"
] as const;

const GEMINI_TOKEN_FILE_NAME = /^mcp-oauth-tokens-.+\.json$/u;
const COPILOT_CREDENTIAL_ENTRIES = ["config.json", "providers.json", "mcp-oauth-config", "mcp-secrets"] as const;

const expandEntries = (entries: readonly string[], base: string): string[] =>
    entries.map((entry) => path.resolve(base, entry));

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

const configuredDatabaseOverride = (): string | null => {
    const override = process.env["OPENCODE_DB"];

    return typeof override === "string" && !IGNORED_DATABASE_OVERRIDES.has(override) ? override : null;
};

const opencodeDatabases = (dataDirectory: string): string[] => {
    const databases = [
        path.join(dataDirectory, OPENCODE_DATABASE_FILE),
        ...existingMatchingFiles(dataDirectory, OPENCODE_DATABASE_NAME)
    ];

    const override = configuredDatabaseOverride();

    if (override !== null) {
        databases.push(path.resolve(dataDirectory, override));
    }

    return databases;
};

const configuredPath = (name: string): string | null => {
    const value = process.env[name];

    return typeof value === "string" && value !== "" ? path.resolve(value) : null;
};

const geminiCredentialPaths = (homeDirectory: string): string[] => {
    const directories = [path.join(homeDirectory, GEMINI_DIRECTORY)];
    const override = configuredPath("GEMINI_CLI_HOME");

    if (override !== null) {
        directories.push(path.join(override, GEMINI_DIRECTORY));
    }

    return [...new Set(directories)].flatMap((directory) => [
        ...GEMINI_CREDENTIAL_ENTRIES.map((entry) => path.join(directory, entry)),
        ...existingMatchingFiles(directory, GEMINI_TOKEN_FILE_NAME)
    ]);
};

const copilotCredentialPaths = (homeDirectory: string): string[] => {
    const directories = [path.join(homeDirectory, COPILOT_DIRECTORY)];
    const override = configuredPath("COPILOT_HOME");

    if (override !== null) {
        directories.push(override);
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
        const dataDirectory = path.join(dataHome, OPENCODE_DATA_DIRECTORY);

        return [
            path.join(dataDirectory, OPENCODE_AUTH_FILE),
            ...opencodeDatabases(dataDirectory).flatMap((database) => [
                database,
                ...SQLITE_SIDECAR_SUFFIXES.map((suffix) => `${database}${suffix}`)
            ])
        ];
    });

export {
    COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    COMMON_PROTECTED_HOME_ENTRIES,
    cliCredentialPaths,
    expandEntries,
    opencodeCredentialPaths
};
