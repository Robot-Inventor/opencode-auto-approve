---
opencode-auto-approve: minor
---

feat: protect sensitive paths in the sandbox

Always deny credential and secret paths to built-in file and search tools, and keep agent config read-only. Restrictions cannot be overridden by permission rules, are refreshed before each sandboxed command, and apply to symlink targets.
