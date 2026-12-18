import { type ParseError, parse, printParseErrorCode } from "jsonc-parser";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type } from "arktype";

const autoApproveOptionsSchema = type({
    "+": "reject",
    enabled: "boolean",
    onEscalate: type("'ask' | 'deny'").default("ask")
});

const sandboxOptionsSchema = type({
    "$schema?": "string",
    "+": "reject",
    autoApprove: type("boolean").or(autoApproveOptionsSchema).default(false),
    network: type("'deny' | 'allow'").default("deny"),
    onUnpermittedPath: type("'deny' | 'ask' | 'allow'").default("deny"),
    readonlyPaths: type("string[]").default(() => []),
    readwritePaths: type("string[]").default(() => [])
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
