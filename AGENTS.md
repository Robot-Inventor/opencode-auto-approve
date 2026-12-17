# AGENTS.md

- Do **NOT** execute dangerous commands to verify the operation of the sandbox. Use safe and harmless commands for such verification.
- Since nested sandboxing is not supported, tests must be executed within `shell_unsandboxed`.
- After completing the task, run the following verification commands.
    - `bun run format`
    - `bun run lint`
    - `bun run test`
    - `bun run build`
