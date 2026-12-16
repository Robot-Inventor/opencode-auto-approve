import { describe, expect, test } from "vitest";
import { quoteWindowsArgument, resolveHostShell, resolveSandboxShell, shellInvocation } from "./shell.js";

const windowsOnly = process.platform === "win32" ? test : test.skip;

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
});
