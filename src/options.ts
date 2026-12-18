import { type ParseError, parse, printParseErrorCode } from "jsonc-parser";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type } from "arktype";

const autoApproveOptionsSchema = type({
    "+": "reject",
    enabled: type("boolean")
        .describe("Enables automated review for `shell_unsandboxed` permission requests.")
        .message("must be a boolean (required)"),
    onEscalate: type("'ask' | 'deny'")
        .describe(
            'Behavior when a review is inconclusive. `"ask"` asks for confirmation, while `"deny"` rejects automatically.'
        )
        .message('must be "ask" or "deny"')
        .default("ask")
});

// Whenever the description of the options is updated, the description in the `README.md` must also be updated.
const sandboxOptionsSchema = type({
    "$schema?": "string",
    "+": "reject",
    autoApprove: type("boolean")
        .or(autoApproveOptionsSchema)
        .describe(
            'Enables automated review by TypeSafe AI\'s Jev for `shell_unsandboxed` permission requests. `onEscalate: "ask"` asks for confirmation when a review is inconclusive, while `"deny"` rejects it automatically. If `onEscalate` is omitted, the default behavior is `"ask"`.\n\nRequires the `TYPESAFE_API_KEY` environment variable to enable automated review.'
        )
        .message('must be a boolean or an object with "enabled" and optional "onEscalate"')
        .default(false),
    network: type("'deny' | 'allow'")
        .describe(
            "Outbound network access for sandboxed commands (`shell`, `grep`, and `glob`). Does not affect OpenCode's web tools or `shell_unsandboxed`."
        )
        .message('must be "allow" or "deny"')
        .default("deny"),
    onUnpermittedPath: type("'deny' | 'ask' | 'allow'")
        .describe(
            'Behavior when `read`, `write`, `edit`, or `patch` accesses an unpermitted path. `"ask"` prompts for approval, and `"allow"` defers to OpenCode\'s permission rules. `shell`, `grep`, and `glob` are always restricted by the sandbox.'
        )
        .message('must be "allow", "ask", or "deny"')
        .default("deny"),
    readonlyPaths: type("string[]")
        .describe("Additional paths with read-only access. Relative paths are resolved from the workspace directory.")
        .message("must be an array of strings")
        .default(() => []),
    readwritePaths: type("string[]")
        .describe("Additional paths with read-write access. Relative paths are resolved from the workspace directory.")
        .message("must be an array of strings")
        .default(() => [])
});

type SandboxOptions = typeof sandboxOptionsSchema.infer;

const CONFIG_DIRECTORY_NAME = "opencode-auto-approve";
const CONFIG_FILE_NAMES = ["config.json", "config.jsonc"] as const;

const resolveSandboxConfigDirectory = (): string => {
    const xdgConfigHome = process.env["XDG_CONFIG_HOME"];

    if (typeof xdgConfigHome === "string" && xdgConfigHome !== "") {
        return path.join(xdgConfigHome, CONFIG_DIRECTORY_NAME);
    }

    return path.join(os.homedir(), ".config", CONFIG_DIRECTORY_NAME);
};

const createInvalidConfigError = (configPath: string, reason: string): Error =>
    new Error(`Invalid sandbox config in ${configPath}: ${reason}`);

const parseSandboxConfig = (configPath: string, content: string): SandboxOptions => {
    const errors: ParseError[] = [];
    const parsed: unknown = parse(content, errors, { allowTrailingComma: true });
    const [firstError] = errors;

    if (typeof firstError !== "undefined") {
        const reason = `${printParseErrorCode(firstError.error)} at offset ${String(firstError.offset)}`;

        throw createInvalidConfigError(configPath, reason);
    }

    const validated = sandboxOptionsSchema(parsed);

    if (validated instanceof type.errors) {
        throw createInvalidConfigError(configPath, validated.summary);
    }

    return validated;
};

const loadSandboxOptions = (configDirectory: string): SandboxOptions => {
    const existingFiles = CONFIG_FILE_NAMES.map((name) => path.join(configDirectory, name)).filter(
        (file) => typeof fs.lstatSync(file, { throwIfNoEntry: false }) !== "undefined"
    );

    if (existingFiles.length === CONFIG_FILE_NAMES.length) {
        throw new Error(`Multiple sandbox config files found: ${existingFiles.join(", ")}`);
    }

    const [configPath] = existingFiles;

    if (typeof configPath === "undefined") return sandboxOptionsSchema.assert({});

    return parseSandboxConfig(configPath, fs.readFileSync(configPath, "utf8"));
};

export { loadSandboxOptions, resolveSandboxConfigDirectory, sandboxOptionsSchema, type SandboxOptions };
