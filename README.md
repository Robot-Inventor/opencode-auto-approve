# opencode-auto-approve

Sandbox and auto-approval plugin for OpenCode.

## Platform compatibility

- Windows: ✅Supported (MXC ProcessContainer)
- Linux: ✅Supported (MXC Bubblewrap 0.11+)
- macOS: Not supported

## Setup

Add the plugin to your OpenCode configuration:

```jsonc
{
    "plugins": ["opencode-auto-approve@latest"],
    "permissions": [
        {
            "action": "shell_unsandboxed",
            "resource": "*",
            "effect": "ask"
        }
    ]
}
```

## Configuration

To customize the plugin, create either `~/.config/opencode-auto-approve/config.json` or `~/.config/opencode-auto-approve/config.jsonc`. Restart the OpenCode server with `opencode service restart` after making changes.

```jsonc
{
    "$schema": "https://cdn.jsdelivr.net/npm/opencode-auto-approve/config.schema.json",
    "autoApprove": false,
    "network": "deny",
    "onUnpermittedPath": "deny",
    "readonlyPaths": [],
    "readwritePaths": []
}
```

<!-- Whenever the following descriptions of options are updated, the corresponding JSON schema descriptions must also be updated. -->

### `autoApprove`

Enables automated review by TypeSafe AI's Jev for `shell_unsandboxed` permission requests. `onEscalate: "ask"` asks for confirmation when a review is inconclusive, while `"deny"` rejects it automatically. If `onEscalate` is omitted, the default behavior is `"ask"`.

Requires the `TYPESAFE_API_KEY` environment variable to enable automated review.

- Variables:
    - `boolean`
    - `{ enabled: boolean, onEscalate?: "ask" | "deny" }`
- Default: `false`

### `network`

Outbound network access for sandboxed commands (`shell`, `grep`, and `glob`). Does not affect OpenCode's web tools or `shell_unsandboxed`.

- Variables: `"deny"` | `"allow"`
- Default: `"deny"`

### `onUnpermittedPath`

Behavior when `read`, `write`, `edit`, or `patch` accesses an unpermitted path. `"ask"` prompts for approval, and `"allow"` defers to OpenCode's permission rules. `shell`, `grep`, and `glob` are always restricted by the sandbox.

- Variables: `"deny"` | `"ask"` | `"allow"`
- Default: `"deny"`

### `readonlyPaths`

Additional paths with read-only access. Relative paths are resolved from the workspace directory.

- Variables: `string[]`
- Default: `[]`

### `readwritePaths`

Additional paths with read-write access. Relative paths are resolved from the workspace directory.

- Variables: `string[]`
- Default: `[]`

## How it works

opencode-auto-approve replaces OpenCode's built-in `shell`, `grep`, and `glob` tools with tools that runs within a sandbox. The plugin also adds a layer of protection to the built-in `read`, `write`, `edit`, and `patch` tools, limiting what they can do. To prevent agents from escaping the protection mechanism, the built-in `cd` tool is disabled.

Agents may request to execute commands outside the sandbox using the `shell_unsandboxed` tool. When `autoApprove` is enabled, an automated system reviews the requests. Based on the scope of the user instructions, as well as the risk and uncertainty associated with the commands, the system determines whether to approve or deny the commands, or to escalate them to the user.

### Filesystem access

The workspace directory and the system temporary directory are read-write by default. The home directory, system directories, and directories on `PATH` are read-only by default. All other paths are blocked by default.

You can customize the filesystem access rules with `readwritePaths` and `readonlyPaths`.

Some sensitive paths listed below are always blocked by the sandbox and built-in file tools, so agents cannot read or write them. This built-in protection cannot be overridden by permission rules. Agents can still access these paths via the `shell_unsandboxed` tool.

Dedicated credential paths and workspace patterns (except `.env` and `.env.*` files) are denied in the sandbox. Some tooling credentials and `.env` / `.env.*` files are read-only for sandboxed commands.

- Credentials
    - `~/.ssh`
    - `~/.aws`
    - `~/.config/gcloud`, `%APPDATA%\gcloud` and `$XDG_CONFIG_HOME/gcloud`
    - `~/.azure`
    - `~/.okta`
    - `~/.vault-token`
    - `~/.terraform.d/credentials.tfrc.json`, `~/.terraformrc` and `%APPDATA%\terraform.rc`
    - `~/.gnupg`, `%APPDATA%\gnupg` and `$XDG_CONFIG_HOME/gnupg`
    - `~/.git-credentials`, `~/.config/git/credentials` and `$XDG_CONFIG_HOME/git/credentials`
    - `~/.netrc` and `~/_netrc`
    - `~/.pgpass` and `%APPDATA%\postgresql\pgpass.conf`
    - `%APPDATA%\Microsoft\Credentials` and `%LOCALAPPDATA%\Microsoft\Credentials`
    - `%APPDATA%\Microsoft\Protect`
    - `%APPDATA%\Microsoft\Vault` and `%LOCALAPPDATA%\Microsoft\Vault`
    - `%APPDATA%\Microsoft\Crypto` and `%LOCALAPPDATA%\Microsoft\Crypto`
    - `~/.codex/auth.json`
    - `~/.local/share/opencode/auth.json` and `$XDG_DATA_HOME/opencode/auth.json`
    - `~/.local/share/opencode/opencode*.db` and `$XDG_DATA_HOME/opencode/opencode*.db` (including `-wal`, `-shm`, and `-journal` sidecars), the database at `OPENCODE_DB`, and their sidecars
    - `~/.claude/.credentials.json` and `~/.claude.json`
    - `~/.gemini/oauth_creds.json`, `~/.gemini/gemini-credentials.json`, `~/.gemini/mcp-oauth-tokens.json`, `~/.gemini/a2a-oauth-tokens.json` and `~/.gemini/mcp-oauth-tokens-*.json` (also under `$GEMINI_CLI_HOME/.gemini` when `GEMINI_CLI_HOME` is set)
    - `~/.copilot/config.json`, `~/.copilot/providers.json`, `~/.copilot/mcp-oauth-config` and `~/.copilot/mcp-secrets` (also under `$COPILOT_HOME` when `COPILOT_HOME` is set)
    - `~/.config/github-copilot/hosts.json`, `$XDG_CONFIG_HOME/github-copilot/hosts.json` and `%LOCALAPPDATA%\github-copilot\hosts.json`
    - `~/.local/share/keyrings` and `$XDG_DATA_HOME/keyrings`
    - `~/.local/share/kwalletd` and `$XDG_DATA_HOME/kwalletd`
- Workspace patterns
    - `.env` and `.env.*` (except `.env.example`)
    - `.aws`
    - `.kube`
    - `secrets`
    - `*.pem`
    - `*.p12`
    - `id_rsa`, `id_ecdsa`, `id_ed25519` and `id_dsa`
    - `credentials.json`
    - `auth.json`
- Write-protected config
    - `.git`
    - `~/.claude` and `.claude`
    - `~/.codex` and `.codex`
    - `.agents`
    - `~/.config/opencode`, `.opencode`, `opencode.json` and `opencode.jsonc`
    - `.mcp.json` (workspace)

### Network access

Outbound network access is blocked by default for sandboxed commands. OpenCode's built-in web search and web fetch tools run outside the sandbox, so control them through OpenCode's permission settings.
