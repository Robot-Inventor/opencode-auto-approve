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

const expandEntries = (entries: readonly string[], base: string): string[] =>
    entries.map((entry) => path.resolve(base, entry));

export {
    COMMON_CREDENTIAL_DENIED_HOME_ENTRIES,
    COMMON_CREDENTIAL_READONLY_HOME_ENTRIES,
    COMMON_PROTECTED_HOME_ENTRIES,
    expandEntries
};
