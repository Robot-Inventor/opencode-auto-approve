# AGENTS.md

- Do **NOT** execute dangerous commands to verify the operation of the sandbox. Use safe and harmless commands for such verification.
- Use ArkType for validation.
- Since nested sandboxing is not supported, tests should be executed with `shell_unsandboxed`.
- After completing the task, run the following commands:
    - `bun run format`
    - `bun run lint`
    - `bun run test`
    - `bun run build`
