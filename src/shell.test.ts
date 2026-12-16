import { describe, expect, test } from "vitest";
import {
    quoteWindowsArgument,
    resolveHostShell,
    resolveRipgrepExecutable,
    resolveSandboxShell,
    shellInvocation
} from "./shell.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const windowsOnly = process.platform === "win32" ? test : test.skip;

const restoreEnvironment = (key: string, value: string | undefined): void => {
    if (typeof value === "undefined") {
        Reflect.deleteProperty(process.env, key);
    } else {
        process.env[key] = value;
    }
};

describe("shell helpers", () => {
    test("builds shell arguments matching OpenCode's shell invocation", () => {
        expect(shellInvocation("C:\\Program Files\\PowerShell\\7\\pwsh.exe", "Get-ChildItem")).toEqual({
            args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Get-ChildItem"],
            windowsVerbatimArguments: false
        });

        expect(shellInvocation("cmd.exe", "dir")).toEqual({
            args: ["/d", "/s", "/c", '"dir"'],
            windowsVerbatimArguments: true
        });

        expect(shellInvocation("/usr/bin/bash", "echo hi")).toEqual({
            args: ["-c", "echo hi"],
            windowsVerbatimArguments: false
        });

        expect(shellInvocation("zsh.exe", "echo hi")).toEqual({
            args: ["+o", "nomatch", "-c", "echo hi"],
            windowsVerbatimArguments: false
        });
    });

    test("quotes Windows arguments for CreateProcess", () => {
        expect(quoteWindowsArgument("plain")).toBe("plain");
        expect(quoteWindowsArgument("")).toBe('""');
        expect(quoteWindowsArgument("with space")).toBe('"with space"');
        expect(quoteWindowsArgument('say "hi"')).toBe('"say \\"hi\\""');
        expect(quoteWindowsArgument("C:\\Program Files\\tool.exe")).toBe('"C:\\Program Files\\tool.exe"');
    });

    windowsOnly("avoids packaged app paths when resolving the sandbox shell", () => {
        const packaged = "C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.7.1.0_x64__test\\pwsh.exe";
        const resolved = resolveSandboxShell(packaged);

        expect(resolved).not.toBe(packaged);
        expect(resolved.toLowerCase().split("\\")).not.toContain("windowsapps");
        expect(typeof resolveHostShell()).toBe("string");
    });

    windowsOnly("rejects unsupported sandbox shells", () => {
        expect(() => resolveSandboxShell("C:\\Program Files\\Git\\bin\\bash.exe")).toThrow(
            "Unsupported shell for the MXC sandbox"
        );
    });

    windowsOnly("prefers OPENCODE_RIPGREP_PATH over rg.exe on PATH", () => {
        const originalPath = process.env["PATH"];
        const originalConfigured = process.env["OPENCODE_RIPGREP_PATH"];
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-ripgrep-override-test-"));
        const pathDirectory = path.join(root, "path");
        const pathRipgrep = path.join(pathDirectory, "rg.exe");
        const configuredRipgrep = path.join(root, "configured-rg.exe");

        fs.mkdirSync(pathDirectory);
        fs.writeFileSync(pathRipgrep, "", "utf8");
        fs.writeFileSync(configuredRipgrep, "", "utf8");
        process.env["PATH"] = pathDirectory;
        process.env["OPENCODE_RIPGREP_PATH"] = configuredRipgrep;

        try {
            expect(resolveRipgrepExecutable()).toBe(configuredRipgrep);
        } finally {
            restoreEnvironment("PATH", originalPath);
            restoreEnvironment("OPENCODE_RIPGREP_PATH", originalConfigured);
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    windowsOnly("resolves cached OpenCode ripgrep when PATH lacks rg.exe", () => {
        const originalPath = process.env["PATH"];
        const originalCache = process.env["XDG_CACHE_HOME"];
        const originalConfigured = process.env["OPENCODE_RIPGREP_PATH"];
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-ripgrep-test-"));
        const cacheHome = path.join(root, "cache");
        const cached = path.join(cacheHome, "opencode", "bin", "ripgrep", "16.0.0-0123456789abcdef", "rg.exe");

        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.writeFileSync(cached, "", "utf8");
        process.env["PATH"] = "";
        process.env["XDG_CACHE_HOME"] = cacheHome;
        delete process.env["OPENCODE_RIPGREP_PATH"];

        try {
            expect(resolveRipgrepExecutable()).toBe(cached);
        } finally {
            restoreEnvironment("PATH", originalPath);
            restoreEnvironment("XDG_CACHE_HOME", originalCache);
            restoreEnvironment("OPENCODE_RIPGREP_PATH", originalConfigured);
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});
