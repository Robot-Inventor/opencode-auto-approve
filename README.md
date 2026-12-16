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
                    "readwritePaths": [],
                    "readonlyPaths": []
                }
            }
        }
    ]
}
```

- `network`: `"deny"` (default) or `"allow"` for outbound network access.
- `readwritePaths`: additional paths to allow read-write access.
- `readonlyPaths`: additional paths to allow read-only access.

Relative paths in `readwritePaths` and `readonlyPaths` are resolved from the workspace directory.
