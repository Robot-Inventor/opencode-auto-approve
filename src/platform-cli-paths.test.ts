import { describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";

const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;

const restoreEnvironment = (key: string, value: string | undefined): void => {
    if (typeof value === "undefined") {
        Reflect.deleteProperty(process.env, key);
    } else {
        process.env[key] = value;
    }
};

interface CliPathsFixture {
    copilotHome: string;
    geminiDirectory: string;
    geminiHome: string;
    root: string;
}

const createCliPathsFixture = (): CliPathsFixture => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cli-paths-test-")));
    const geminiHome = path.join(root, "gemini-home");
    const geminiDirectory = path.join(geminiHome, ".gemini");
    const copilotHome = path.join(root, "copilot-home");

    fs.mkdirSync(geminiDirectory, { recursive: true });
    fs.mkdirSync(copilotHome, { recursive: true });
    fs.writeFileSync(path.join(geminiDirectory, "mcp-oauth-tokens-v2.json"), "{}", "utf8");

    return {
        copilotHome,
        geminiDirectory,
        geminiHome,
        root
    };
};

describe("platform paths Gemini CLI and Copilot CLI credentials", () => {
    supportedPlatform("protects default Gemini CLI and Copilot CLI credential paths", () => {
        const home = platform.paths.homeDirectory;
        const denied = platform.paths.credentialDeniedHomePaths();

        expect(denied).toEqual(
            expect.arrayContaining([
                path.join(home, ".gemini", "oauth_creds.json"),
                path.join(home, ".gemini", "gemini-credentials.json"),
                path.join(home, ".gemini", "mcp-oauth-tokens.json"),
                path.join(home, ".gemini", "a2a-oauth-tokens.json"),
                path.join(home, ".copilot", "config.json"),
                path.join(home, ".copilot", "providers.json"),
                path.join(home, ".copilot", "mcp-oauth-config"),
                path.join(home, ".copilot", "mcp-secrets"),
                path.join(home, ".config", "github-copilot", "hosts.json")
            ])
        );

        expect(denied).not.toContain(path.join(home, ".gemini", "settings.json"));
        expect(denied).not.toContain(path.join(home, ".gemini", "google_accounts.json"));

        if (process.platform === "win32") {
            const localAppData = process.env["LOCALAPPDATA"] ?? path.join(home, "AppData", "Local");

            expect(denied).toContain(path.join(localAppData, "github-copilot", "hosts.json"));
        }
    });

    supportedPlatform("protects overridden Gemini CLI and Copilot CLI credential paths", async () => {
        const fixture = createCliPathsFixture();
        const originalGeminiHome = process.env["GEMINI_CLI_HOME"];
        const originalCopilotHome = process.env["COPILOT_HOME"];

        process.env["GEMINI_CLI_HOME"] = fixture.geminiHome;
        process.env["COPILOT_HOME"] = fixture.copilotHome;
        vi.resetModules();

        try {
            const { platform: reloadedPlatform } = await import("./platform");
            const denied = reloadedPlatform.paths.credentialDeniedHomePaths();

            expect(denied).toEqual(
                expect.arrayContaining([
                    path.join(fixture.geminiDirectory, "oauth_creds.json"),
                    path.join(fixture.geminiDirectory, "mcp-oauth-tokens-v2.json"),
                    path.join(fixture.copilotHome, "config.json"),
                    path.join(fixture.copilotHome, "providers.json"),
                    path.join(fixture.copilotHome, "mcp-oauth-config"),
                    path.join(fixture.copilotHome, "mcp-secrets")
                ])
            );
        } finally {
            restoreEnvironment("GEMINI_CLI_HOME", originalGeminiHome);
            restoreEnvironment("COPILOT_HOME", originalCopilotHome);
            vi.resetModules();
            fs.rmSync(fixture.root, { force: true, recursive: true });
        }
    });
});
