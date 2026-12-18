import { afterEach, describe, expect, test } from "vitest";
import { loadSandboxOptions, resolveSandboxConfigDirectory, sandboxOptionsSchema } from "./options";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_OPTIONS = {
    autoApprove: false,
    network: "deny",
    onUnpermittedPath: "deny",
    readonlyPaths: [],
    readwritePaths: []
} as const;

const directories: string[] = [];

const createConfigDirectory = (): string => {
    const directory = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-options-test-")));

    directories.push(directory);

    return directory;
};

const withXdgConfigHome = <T>(value: string | null, body: () => T): T => {
    const original = process.env["XDG_CONFIG_HOME"];

    try {
        if (value === null) {
            delete process.env["XDG_CONFIG_HOME"];
        } else {
            process.env["XDG_CONFIG_HOME"] = value;
        }

        return body();
    } finally {
        if (typeof original === "undefined") {
            delete process.env["XDG_CONFIG_HOME"];
        } else {
            process.env["XDG_CONFIG_HOME"] = original;
        }
    }
};

afterEach(() => {
    while (directories.length) {
        const directory = directories.pop();

        if (typeof directory !== "undefined") {
            fs.rmSync(directory, { force: true, recursive: true });
        }
    }
});

describe("resolveSandboxConfigDirectory", () => {
    test("uses XDG_CONFIG_HOME when configured", () => {
        const xdgConfigHome = path.join(os.tmpdir(), "xdg-config-home");

        expect(withXdgConfigHome(xdgConfigHome, resolveSandboxConfigDirectory)).toBe(
            path.join(xdgConfigHome, "opencode-auto-approve")
        );
    });

    test("falls back to ~/.config when XDG_CONFIG_HOME is unset or empty", () => {
        const expected = path.join(os.homedir(), ".config", "opencode-auto-approve");

        expect(withXdgConfigHome(null, resolveSandboxConfigDirectory)).toBe(expected);
        expect(withXdgConfigHome("", resolveSandboxConfigDirectory)).toBe(expected);
    });
});

describe("loadSandboxOptions", () => {
    test("uses defaults when the config directory or files do not exist", () => {
        const directory = createConfigDirectory();

        expect(loadSandboxOptions(directory)).toEqual(DEFAULT_OPTIONS);
        expect(loadSandboxOptions(path.join(directory, "missing"))).toEqual(DEFAULT_OPTIONS);
    });

    test("reads sandbox options from config.json", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(
            path.join(directory, "config.json"),
            JSON.stringify({
                autoApprove: true,
                network: "allow",
                onUnpermittedPath: "ask",
                readonlyPaths: ["readonly"],
                readwritePaths: ["write"]
            }),
            "utf8"
        );

        expect(loadSandboxOptions(directory)).toEqual({
            autoApprove: true,
            network: "allow",
            onUnpermittedPath: "ask",
            readonlyPaths: ["readonly"],
            readwritePaths: ["write"]
        });
    });

    test("parses comments and trailing commas in both config.json and config.jsonc", () => {
        for (const name of ["config.json", "config.jsonc"]) {
            const directory = createConfigDirectory();

            fs.writeFileSync(
                path.join(directory, name),
                `{
                    // Sandbox network policy.
                    "network": "allow",
                    "readonlyPaths": ["readonly"],
                }`,
                "utf8"
            );

            expect(loadSandboxOptions(directory)).toEqual({
                ...DEFAULT_OPTIONS,
                network: "allow",
                readonlyPaths: ["readonly"]
            });
        }
    });

    test("allows a $schema reference", () => {
        const directory = createConfigDirectory();
        const schemaUrl = "https://example.com/config.schema.json";

        fs.writeFileSync(
            path.join(directory, "config.jsonc"),
            JSON.stringify({ $schema: schemaUrl, network: "allow" }),
            "utf8"
        );

        expect(loadSandboxOptions(directory)).toEqual({
            ...DEFAULT_OPTIONS,
            $schema: schemaUrl,
            network: "allow"
        });
    });
});

describe("loadSandboxOptions validation", () => {
    test("rejects the config when both candidate files exist", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(path.join(directory, "config.json"), "{}", "utf8");
        fs.writeFileSync(path.join(directory, "config.jsonc"), "{}", "utf8");

        expect(() => loadSandboxOptions(directory)).toThrow("Multiple sandbox config files found");
    });

    test("rejects malformed JSONC with the config path", () => {
        const directory = createConfigDirectory();
        const configPath = path.join(directory, "config.jsonc");

        fs.writeFileSync(configPath, "{ invalid", "utf8");

        expect(() => loadSandboxOptions(directory)).toThrow(`Invalid sandbox config in ${configPath}`);
    });

    test("rejects invalid sandbox option values with the config path", () => {
        const directory = createConfigDirectory();
        const configPath = path.join(directory, "config.json");

        fs.writeFileSync(configPath, JSON.stringify({ network: "invalid" }), "utf8");

        expect(() => loadSandboxOptions(directory)).toThrow(`Invalid sandbox config in ${configPath}`);
        expect(() => loadSandboxOptions(directory)).toThrow('network: must be "allow" or "deny"');
    });

    test("rejects unknown option keys", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(path.join(directory, "config.json"), JSON.stringify({ readWritePaths: ["typo"] }), "utf8");

        expect(() => loadSandboxOptions(directory)).toThrow("readWritePaths must be removed");
    });

    test("rejects invalid autoApprove options", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(
            path.join(directory, "config.json"),
            JSON.stringify({
                autoApprove: {
                    enabled: true,
                    onEscalate: "allow"
                }
            }),
            "utf8"
        );

        expect(() => loadSandboxOptions(directory)).toThrow('autoApprove.onEscalate: must be "ask" or "deny"');
    });

    test("reports actionable messages for invalid option values", () => {
        const directory = createConfigDirectory();
        const cases = [
            [
                '{ "autoApprove": "invalid" }',
                'autoApprove: must be a boolean or an object with "enabled" and optional "onEscalate"'
            ],
            ['{ "autoApprove": {} }', "autoApprove.enabled: must be a boolean (required)"],
            ['{ "autoApprove": { "enabled": "invalid" } }', "autoApprove.enabled: must be a boolean (required)"],
            ['{ "onUnpermittedPath": "invalid" }', 'onUnpermittedPath: must be "allow", "ask", or "deny"'],
            ['{ "readonlyPaths": "invalid" }', "readonlyPaths: must be an array of strings"],
            ['{ "readwritePaths": "invalid" }', "readwritePaths: must be an array of strings"]
        ] as const;

        for (const [content, message] of cases) {
            fs.writeFileSync(path.join(directory, "config.json"), content, "utf8");

            expect(() => loadSandboxOptions(directory)).toThrow(message);
        }
    });

    test("rejects a config candidate path that exists but cannot be read as a file", () => {
        const directory = createConfigDirectory();

        fs.mkdirSync(path.join(directory, "config.json"));

        expect(() => loadSandboxOptions(directory)).toThrow("EISDIR");
    });
});

describe("loadSandboxOptions autoApprove", () => {
    test("reads escalation settings from an object", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(
            path.join(directory, "config.json"),
            JSON.stringify({
                autoApprove: {
                    enabled: true,
                    onEscalate: "deny"
                }
            }),
            "utf8"
        );

        expect(loadSandboxOptions(directory)).toEqual({
            ...DEFAULT_OPTIONS,
            autoApprove: {
                enabled: true,
                onEscalate: "deny"
            }
        });
    });

    test("defaults onEscalate to ask when autoApprove is an object without it", () => {
        const directory = createConfigDirectory();

        fs.writeFileSync(
            path.join(directory, "config.json"),
            JSON.stringify({
                autoApprove: {
                    enabled: true
                }
            }),
            "utf8"
        );

        expect(loadSandboxOptions(directory)).toEqual({
            ...DEFAULT_OPTIONS,
            autoApprove: {
                enabled: true,
                onEscalate: "ask"
            }
        });
    });
});

describe("config.schema.json", () => {
    test("matches the sandbox options schema generated from arktype", () => {
        const schemaText = fs.readFileSync(new URL("../config.schema.json", import.meta.url), "utf8");

        expect(JSON.parse(schemaText)).toEqual(sandboxOptionsSchema.toJsonSchema());
    });
});
