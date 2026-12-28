import type { SandboxOptions } from "../options";

interface SandboxBackendPlatform {
    readonly containment: string;
    readonly executableName: string;
    readonly allowMissingFilesystemPaths: boolean;
    resolveExecutable(): string;
    installExecutable(source: string, destination: string): void;
    probe(executable: string, network: SandboxOptions["network"]): void;
    createBackendConfig(capabilities: readonly string[]): Record<string, unknown>;
    buildEnvironmentEntries(env: Record<string, string | undefined>): string[];
    createRuntimeDirectory(): string;
}

interface LaunchEnvironmentInput {
    env: Record<string, string | undefined>;
    shell: string;
    executable: string;
    configPath: string;
}

interface ShellPlatform {
    buildArgvCommandLine(executable: string, args: readonly string[]): string;
    buildLaunchCommand(shell: string, executable: string, configPath: string): string;
    buildProcessCommandLine(shell: string, command: string): string;
    applyLaunchEnvironment?(input: LaunchEnvironmentInput): void;
    resolveHostShell(): string;
    resolveRipgrepExecutable(): string;
    resolveSandboxShell(shell: string): string;
}

interface PathPlatform {
    pathKey(value: string): string;
    normalizeRequestedPath(value: string): string;
    normalizeSearchPath(value: string): string;
    expandHome(value: string): string | null;
    readonly homeDirectory: string;
    credentialDeniedHomePaths(): readonly string[];
    credentialReadonlyHomePaths(): readonly string[];
    protectedHomeDirectories(): readonly string[];
    readOnlySystemPaths(): string[];
    /** Returns every path that refers to the same file, or null when the platform cannot enumerate hard links. */
    listHardLinks(file: string): readonly string[] | null;
}

interface Platform {
    readonly displayName: string;
    readonly notDirectoryErrorCodes: readonly number[];
    readonly sandbox: SandboxBackendPlatform;
    readonly shell: ShellPlatform;
    readonly paths: PathPlatform;
}

export type { LaunchEnvironmentInput, PathPlatform, Platform };
