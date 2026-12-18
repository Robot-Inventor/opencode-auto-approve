# opencode-auto-approve

Sandbox and auto-approval plugin for OpenCode.

## Platform compatibility

- Windows: Supported (MXC ProcessContainer)
- Linux: Supported (MXC Bubblewrap 0.11+)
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

## How it works

- **Sandboxed tools**: The built-in `shell`, `grep`, and `glob` tools run inside the sandbox. The `read`, `write`, `edit`, and `patch` tools follow the same filesystem rules, and `cd` is disabled.
- **Filesystem access**:
    - **Read-write**: The workspace directory and the system temporary directory.
    - **Read-only**: The home directory, system directories, and directories on `PATH`
    - **Blocked**: All other paths by default
- **Sensitive paths**: These paths are always denied to the built-in file tools and search tools regardless of `onUnpermittedPath`, and cannot be overridden by permission rules:
    - **Credentials**: `~/.ssh`, `~/.aws`, `~/.config/gcloud`, `%APPDATA%\gcloud`, `$XDG_CONFIG_HOME/gcloud`, `~/.azure`, `~/.okta`, `~/.vault-token`, `~/.terraform.d/credentials.tfrc.json`, `~/.terraformrc`, `%APPDATA%\terraform.rc`, `~/.gnupg`, `%APPDATA%\gnupg`, `$XDG_CONFIG_HOME/gnupg`, `~/.git-credentials`, `~/.config/git/credentials`, `$XDG_CONFIG_HOME/git/credentials`, `~/.netrc`, `~/_netrc`, `~/.pgpass`, `%APPDATA%\postgresql\pgpass.conf`, `~/.codex/auth.json`, `~/.claude/.credentials.json`, `~/.claude.json`, `$XDG_DATA_HOME/keyrings` (`~/.local/share/keyrings`), `$XDG_DATA_HOME/kwalletd` (`~/.local/share/kwalletd`)
    - **Workspace patterns**: `.env` and `.env.*` (except `.env.example`), `.aws`, `.kube`, `secrets`, `*.pem`, `*.p12`, `id_rsa`, `id_ecdsa`, `id_ed25519`, `id_dsa`, `credentials.json`, `auth.json`
    - **Sandboxed commands**: Dedicated credential paths and workspace patterns (except `.env` and `.env.*` files) are denied in the MXC sandbox. Tooling credentials (`~/.npmrc`, `~/.kube`, `~/.config/gh/hosts.yml`, `$XDG_CONFIG_HOME/gh/hosts.yml`, `%APPDATA%\GitHub CLI\hosts.yml`, `~/.docker/config.json`) and `.env` / `.env.*` files are read-only for sandboxed commands so development servers and tools can read them.
    - **Write-protected config**: `.git`, `.claude`, `.codex`, `.agents`, `.opencode`, `opencode.json`, `opencode.jsonc`, `.mcp.json` (workspace), plus `~/.claude`, `~/.codex`, and `~/.config/opencode` are read-only for the built-in file tools and sandboxed commands. Writes require `shell_unsandboxed`.
    - **Unsandboxed shell**: `shell_unsandboxed` is not restricted by these paths and remains controlled by OpenCode's permission settings for `shell_unsandboxed`.
    - **Sandboxed shell notes**: Workspace restrictions are refreshed before each sandboxed command, so files created before a command are protected on that command. A protected file created inside the same sandboxed command is only protected from the next command onward. Workspace scanning for sandboxed commands skips `node_modules`, `.git`, and linked directories; the built-in file and search tools still resolve links and enforce all patterns everywhere. `.env` write protection for sandboxed commands is derived from workspace scanning; `.env` files in the system temporary directory or additional readwrite roots outside the workspace are not scanned.
- **Network access**: Outbound network access is blocked by default for sandboxed commands. OpenCode's built-in web search and web fetch tools run outside the sandbox, so control them through OpenCode's permission settings.
- **Unsandboxed fallback**: Registers a `shell_unsandboxed` tool for commands that cannot run inside the sandbox. Agents are instructed to try `shell` first and fall back to `shell_unsandboxed` only when needed, checking the `shell_unsandboxed` permission on every call.
- **Unsandboxed auto-approval**: When `autoApprove` is enabled and `TYPESAFE_API_KEY` is set, each `shell_unsandboxed` permission request that would otherwise ask is reviewed with TypeSafe Jev. Configured deny rules are never overridden.

## Configuration

To customize the sandbox, create either `config.json` or `config.jsonc` in `~/.config/opencode-auto-approve/` (or `$XDG_CONFIG_HOME/opencode-auto-approve/` if `XDG_CONFIG_HOME` is set). Restart OpenCode after making changes.

```jsonc
{
    "$schema": "https://cdn.jsdelivr.net/npm/opencode-auto-approve/config.schema.json",
    "network": "deny",
    "onUnpermittedPath": "deny",
    "autoApprove": false,
    "readwritePaths": [],
    "readonlyPaths": []
}
```

- `network` (`"deny"` | `"allow"`, default: `"deny"`): Outbound network access for sandboxed commands (`shell`, `grep`, and `glob`). Does not affect OpenCode's web tools or `shell_unsandboxed`.
- `onUnpermittedPath` (`"deny"` | `"ask"` | `"allow"`, default: `"deny"`): Behavior when `read`, `write`, `edit`, or `patch` accesses an unpermitted path. `"ask"` prompts for approval, and `"allow"` defers to OpenCode's permission rules. (`shell`, `grep`, and `glob` are always restricted by the sandbox.)
- `autoApprove` (`boolean`, default: `false`): Enables TypeSafe Jev review for `shell_unsandboxed` permission requests. Requires the `TYPESAFE_API_KEY` environment variable; requests wait 10 seconds for the API response before falling back to user confirmation.
- `readwritePaths` (`string[]`, default: `[]`): Additional paths with read-write access. Relative paths are resolved from the workspace directory.
- `readonlyPaths` (`string[]`, default: `[]`): Additional paths with read-only access. Relative paths are resolved from the workspace directory.

The config directory itself is always read-only inside the sandbox.
