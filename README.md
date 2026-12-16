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
- The `cd` tool is rejected while the sandbox is active so relative paths stay relative to the workspace.
- Network access is denied by default.
- Environment variables from OpenCode's shell invocation are inherited.

Supported sandbox shells are `cmd.exe` and PowerShell. Git Bash/MSYS shells cannot initialize inside the MXC process container and are rejected with an explicit error.

The plugin also registers the `shell_unsandboxed` tool for running commands directly on the host. Each call requires user permission (`shell_unsandboxed`).

## Configuration

```jsonc
{
    "plugins": [
        {
            "package": "opencode-auto-approve",
            "options": {
                "sandbox": {
                    "network": "deny",
                    "onUnpermittedPath": "deny",
                    "readwritePaths": [],
                    "readonlyPaths": []
                }
            }
        }
    ]
}
```

- `network`: `"deny"` (default) or `"allow"` for outbound network access.
- `onUnpermittedPath`: `"deny"` (default), `"ask"`, or `"allow"` when a built-in file tool accesses a path outside the sandbox. `"ask"` requests user approval, and `"allow"` defers to OpenCode's normal permission rules. Verification failures, the plugin runtime directory, environment-prefixed resources, and unresolvable or wildcard paths are still denied.
- `readwritePaths`: additional paths to allow read-write access.
- `readonlyPaths`: additional paths to allow read-only access.

Relative paths in `readwritePaths` and `readonlyPaths` are resolved from the workspace directory.
