# opencode-auto-approve

Sandbox and auto-approval plugin for OpenCode.

## Platform compatibility

- Windows: Supported
- Linux: Not supported
- macOS: Not supported

### Windows sandbox

On Windows, the built-in `shell` tool runs commands through [Microsoft eXecution Container (MXC)](https://github.com/microsoft/mxc) using the `processcontainer` backend. The plugin checks MXC availability when it loads and throws if MXC cannot enforce the sandbox on the host.

- The workspace and `%TEMP%` are read-write.
- `%USERPROFILE%`, system directories, and tool directories on `PATH` are read-only.
- The built-in `read`, `write`, `edit`, and `patch` tools use the same filesystem policy, resolving symlinks and junctions to their final targets.
- File tool paths are checked before writes commit. A concurrent process swapping a symlink or junction between the check and the operation is outside what this plugin can prevent.
- The built-in `grep` and `glob` tools run ripgrep inside MXC with the same filesystem and network policy. Their filesystem access is enforced by the sandbox instead of host-side path resolution; malformed arguments such as NUL bytes are rejected before launch, and search fails closed when ripgrep or MXC is unavailable.
- The `cd` tool is rejected while the sandbox is active so relative paths stay relative to the workspace.
- Network access is denied by default for commands run inside the sandbox.
- The sandbox covers the built-in `shell`, `grep`, and `glob` tools, plus the file access checks for `read`, `write`, `edit`, and `patch`. OpenCode's built-in web search and web fetch tools run in the OpenCode process outside the sandbox, so the sandbox's network policy does not affect them. Control those tools with OpenCode's own permission settings.
- Environment variables from OpenCode's shell invocation are inherited.

Supported sandbox shells are `cmd.exe` and PowerShell. Git Bash/MSYS shells cannot initialize inside the MXC process container and are rejected with an explicit error.

The plugin also registers the `shell_unsandboxed` tool as a direct tool for running commands directly on the host, and notes that fallback in the built-in `shell` tool description. Each call requires user permission (`shell_unsandboxed`). It supports background execution: pass `background: true`, or let a foreground command exceed its timeout and it moves to the background. The session is notified when the command finishes. Output is stored under OpenCode's shell directory (`<data>/shell/<projectID>/<shellID>-unsandboxed.out`), with previews keeping the beginning and end within 50 KiB and 2,000 lines. Outputs older than 7 days are removed best-effort on startup and hourly.

## Configuration

Sandbox settings live in a dedicated JSONC file, separate from OpenCode's configuration:

- Location: `$XDG_CONFIG_HOME/opencode-auto-approve/config.json` or `config.jsonc`. When `XDG_CONFIG_HOME` is unset or empty, `~/.config/opencode-auto-approve/` is used.
- Use either `config.json` or `config.jsonc`. Both are parsed as JSONC, so comments and trailing commas are allowed. If both files exist, plugin setup fails with an error.
- If neither file exists, the defaults are used. Malformed JSONC, schema violations, and read errors fail plugin setup.
- Settings are loaded once during plugin setup. Restart OpenCode after editing the file.
- Sandbox options passed through OpenCode's plugin `options` are ignored.

```jsonc
{
    // Enables editor completion and validation.
    "$schema": "https://cdn.jsdelivr.net/npm/opencode-auto-approve/config.schema.json",
    // "deny" (default) or "allow"
    "network": "deny",
    // "deny" (default), "ask", or "allow"
    "onUnpermittedPath": "deny",
    "readwritePaths": [],
    "readonlyPaths": []
}
```

Editors with JSON Schema support, such as VS Code, use the `$schema` property to provide completion and validation for the settings below. The schema is included in the package as `config.schema.json` and is also available from the repository at `https://raw.githubusercontent.com/Robot-Inventor/opencode-auto-approve/main/config.schema.json`.

- `network`: `"deny"` (default) or `"allow"` for outbound network access from commands run inside the sandbox (the built-in `shell` tool and the ripgrep processes used by `grep` and `glob`). It does not affect OpenCode's built-in web search and web fetch tools, nor `shell_unsandboxed`, because they run outside the sandbox.
- `onUnpermittedPath`: `"deny"` (default), `"ask"`, or `"allow"` when `read`, `write`, `edit`, `patch`, or external-directory path checks access a path outside the sandbox. `"ask"` requests user approval, and `"allow"` defers to OpenCode's normal permission rules. Verification failures, the plugin runtime directory, environment-prefixed resources, and wildcard external-directory patterns are still denied. `grep` and `glob` search paths are enforced by the MXC sandbox instead of this host-side path check.
- `readwritePaths`: additional paths to allow read-write access.
- `readonlyPaths`: additional paths to allow read-only access.

Relative paths in `readwritePaths` and `readonlyPaths` are resolved from the workspace directory.

The sandbox configuration directory is always read-only inside the sandbox. Reading is allowed, but creating, writing, editing, overwriting, deleting, or renaming anything in that directory is always denied, even when `readwritePaths`, `onUnpermittedPath`, or OpenCode's permission rules would otherwise allow it. This applies to the host-side checks for `read`, `write`, `edit`, and `patch`, and to commands run inside MXC (`shell`, `grep`, and `glob`). The directory is protected even before it or the config file exists. `shell_unsandboxed`, OpenCode itself running outside the sandbox, and manual edits on the host are outside this restriction.

Registering the plugin in OpenCode's configuration does not require any plugin options:

```jsonc
{
    "plugins": [
        {
            "package": "opencode-auto-approve"
        }
    ],
    "permissions": [
        {
            "action": "shell_unsandboxed",
            "resource": "*",
            "effect": "ask"
        }
    ]
}
```
