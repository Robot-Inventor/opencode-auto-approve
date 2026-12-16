import { type } from "arktype";

const sandboxOptionsSchema = type({
    network: "'deny' | 'allow' = 'deny'",
    readonlyPaths: "string[] = []",
    readwritePaths: "string[] = []"
});

const pluginOptionsSchema = type({
    "sandbox?": sandboxOptionsSchema
});

type SandboxOptions = typeof sandboxOptionsSchema.infer;

const parseSandboxOptions = (options: Readonly<Record<string, unknown>>): SandboxOptions => {
    const parsed = pluginOptionsSchema.assert(options);

    return parsed.sandbox ?? sandboxOptionsSchema.assert({});
};

export { parseSandboxOptions, type SandboxOptions };
