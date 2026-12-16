import { type } from "arktype";

const sandboxOptionsSchema = type({
    "+": "reject",
    network: "'deny' | 'allow' = 'deny'",
    onUnpermittedPath: "'deny' | 'ask' | 'allow' = 'deny'",
    readonlyPaths: "string[] = []",
    readwritePaths: "string[] = []"
});

const pluginOptionsSchema = type({
    "+": "reject",
    "sandbox?": sandboxOptionsSchema
});

type SandboxOptions = typeof sandboxOptionsSchema.infer;

const parseSandboxOptions = (options: Record<string, unknown>): SandboxOptions => {
    const parsed = pluginOptionsSchema.assert(options);

    return parsed.sandbox ?? sandboxOptionsSchema.assert({});
};

export { parseSandboxOptions, type SandboxOptions };
