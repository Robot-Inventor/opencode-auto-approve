# opencode-auto-approve

Sandbox and auto-approval plugin for OpenCode.

## Platform compatibility

- Windows: Supported
- Linux: Not supported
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

- **Sandboxed tools**: The built-in `shell`, `grep`, and `glob` tools run inside the MXC sandbox. The `read`, `write`, `edit`, and `patch` tools follow the same filesystem rules, and `cd` is disabled.
- **Filesystem access**:
    - **Read-write**: The workspace directory and `%TEMP%`
    - **Read-only**: `%USERPROFILE%`, system directories, and directories on `PATH`
    - **Blocked**: All other paths by default
- **Network access**: Outbound network access is blocked by default for sandboxed commands. OpenCode's built-in web search and web fetch tools run outside the sandbox, so control them through OpenCode's permission settings.
- **Unsandboxed fallback**: Registers a `shell_unsandboxed` tool for commands that cannot run inside the sandbox. Agents are instructed to try `shell` first and fall back to `shell_unsandboxed` only when needed, checking the `shell_unsandboxed` permission on every call.

## Configuration

To customize the sandbox, create either `config.json` or `config.jsonc` in `~/.config/opencode-auto-approve/` (or `$XDG_CONFIG_HOME/opencode-auto-approve/` if `XDG_CONFIG_HOME` is set). Restart OpenCode after making changes.

```jsonc
{
    "$schema": "https://cdn.jsdelivr.net/npm/opencode-auto-approve/config.schema.json",
    "network": "deny",
    "onUnpermittedPath": "deny",
    "readwritePaths": [],
    "readonlyPaths": []
}
```

- `network` (`"deny"` | `"allow"`, default: `"deny"`): Outbound network access for sandboxed commands (`shell`, `grep`, and `glob`). Does not affect OpenCode's web tools or `shell_unsandboxed`.
- `onUnpermittedPath` (`"deny"` | `"ask"` | `"allow"`, default: `"deny"`): Behavior when `read`, `write`, `edit`, or `patch` accesses an unpermitted path. `"ask"` prompts for approval, and `"allow"` defers to OpenCode's permission rules. (`shell`, `grep`, and `glob` are always restricted by the sandbox.)
- `readwritePaths` (`string[]`, default: `[]`): Additional paths with read-write access. Relative paths are resolved from the workspace directory.
- `readonlyPaths` (`string[]`, default: `[]`): Additional paths with read-only access. Relative paths are resolved from the workspace directory.

The config directory itself is always read-only inside the sandbox.
