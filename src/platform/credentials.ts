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

const expandEntries = (entries: readonly string[], base: string): string[] =>
    entries.map((entry) => path.resolve(base, entry));

const existingOpencodeDatabases = (dataDirectory: string): string[] => {
    try {
        return fs
            .readdirSync(dataDirectory, { withFileTypes: true })
            .filter((entry) => !entry.isDirectory() && OPENCODE_DATABASE_NAME.test(entry.name))
            .map((entry) => path.join(dataDirectory, entry.name));
    } catch {
        return [];
    }
};

const configuredDatabaseOverride = (): string | null => {
    const override = process.env["OPENCODE_DB"];

    return typeof override === "string" && !IGNORED_DATABASE_OVERRIDES.has(override) ? override : null;
};

const opencodeDatabases = (dataDirectory: string): string[] => {
    const databases = [path.join(dataDirectory, OPENCODE_DATABASE_FILE), ...existingOpencodeDatabases(dataDirectory)];
    const override = configuredDatabaseOverride();

    if (override !== null) {
        databases.push(path.resolve(dataDirectory, override));
    }

    return databases;
};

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
    expandEntries,
    opencodeCredentialPaths
};
