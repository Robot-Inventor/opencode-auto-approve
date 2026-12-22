import { describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";

const linuxOnly = process.platform === "linux" ? test : test.skip;
const windowsOnly = process.platform === "win32" ? test : test.skip;
const supportedPlatform = process.platform === "win32" || process.platform === "linux" ? test : test.skip;

const restoreEnvironment = (key: string, value: string | undefined): void => {
    if (typeof value === "undefined") {
        Reflect.deleteProperty(process.env, key);
    } else {
        process.env[key] = value;
    }
};

const SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"] as const;

const withSidecars = (database: string): string[] => [
    database,
    ...SIDECAR_SUFFIXES.map((suffix) => `${database}${suffix}`)
];

interface OpencodePathsFixture {
    dataDirectory: string;
    dataHome: string;
    defaultDataDirectory: string;
    overrideDatabase: string;
    root: string;
}

const createOpencodePathsFixture = (): OpencodePathsFixture => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-paths-test-")));
    const dataHome = path.join(root, "data");
    const dataDirectory = path.join(dataHome, "opencode");
    const defaultDataDirectory = path.join(platform.paths.homeDirectory, ".local", "share", "opencode");
    const overrideDatabase = path.join(root, "outside", "custom.db");

    fs.mkdirSync(dataDirectory, { recursive: true });
    fs.mkdirSync(path.dirname(overrideDatabase), { recursive: true });

    for (const file of ["opencode-v1.db", "opencode-custom.db", "notes.txt"]) {
        fs.writeFileSync(path.join(dataDirectory, file), "", "utf8");
    }

    fs.writeFileSync(overrideDatabase, "", "utf8");

    return {
        dataDirectory,
        dataHome,
        defaultDataDirectory,
        overrideDatabase,
        root
    };
};

const withOpencodeEnvironment = async (
    dataHome: string,
    database: string,
    body: (reloadedPlatform: typeof platform) => Promise<void> | void
): Promise<void> => {
    const originalDataHome = process.env["XDG_DATA_HOME"];
    const originalDatabase = process.env["OPENCODE_DB"];

    process.env["XDG_DATA_HOME"] = dataHome;
    process.env["OPENCODE_DB"] = database;
    vi.resetModules();

    try {
        const { platform: reloadedPlatform } = await import("./platform");

        await body(reloadedPlatform);
    } finally {
        restoreEnvironment("XDG_DATA_HOME", originalDataHome);
        restoreEnvironment("OPENCODE_DB", originalDatabase);
        vi.resetModules();
    }
};

describe("platform paths", () => {
    supportedPlatform("compares path keys according to platform case sensitivity", () => {
        const value = "Sample/Path";

        expect(platform.paths.pathKey(value)).toBe(process.platform === "linux" ? value : value.toLowerCase());
    });

    test("expands home-relative paths", () => {
        const home = platform.paths.homeDirectory;

        expect(platform.paths.expandHome("~")).toBe(home);
        expect(platform.paths.expandHome("~/file.txt")).toBe(path.join(home, "file.txt"));
        expect(platform.paths.expandHome("relative.txt")).toBeNull();
    });

    linuxOnly("protects Linux credential, keyring, and config paths", () => {
        const configHome =
            typeof process.env["XDG_CONFIG_HOME"] === "string" && process.env["XDG_CONFIG_HOME"] !== ""
                ? path.resolve(process.env["XDG_CONFIG_HOME"])
                : path.join(platform.paths.homeDirectory, ".config");

        const denied = platform.paths.credentialDeniedHomePaths();
        const readonly = platform.paths.credentialReadonlyHomePaths();
        const protectedHome = platform.paths.protectedHomeDirectories();

        expect(denied.some((entry) => entry.endsWith(path.join("keyrings")))).toBe(true);
        expect(denied.some((entry) => entry.endsWith(path.join("kwalletd")))).toBe(true);
        expect(denied.some((entry) => entry.endsWith(path.join("gcloud")))).toBe(true);
        expect(readonly).toContain(path.join(configHome, "gh", "hosts.yml"));
        expect(protectedHome).toContain(path.join(configHome, "opencode"));
    });

    linuxOnly("treats requested paths as native POSIX paths", () => {
        expect(platform.paths.normalizeRequestedPath("/mnt/c/work")).toBe("/mnt/c/work");
    });

    linuxOnly("preserves absolute paths reported by search tools", () => {
        expect(platform.paths.normalizeSearchPath("/tmp/workspace/src/a.ts")).toBe("/tmp/workspace/src/a.ts");
        expect(platform.paths.normalizeSearchPath("./src/a.ts")).toBe("src/a.ts");
    });

    linuxOnly("protects both default and XDG paths when XDG overrides are set", async () => {
        const originalConfigHome = process.env["XDG_CONFIG_HOME"];
        const originalDataHome = process.env["XDG_DATA_HOME"];
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "linux-paths-xdg-test-")));
        const xdgConfigHome = path.join(root, "config");
        const xdgDataHome = path.join(root, "data");
        const home = platform.paths.homeDirectory;

        process.env["XDG_CONFIG_HOME"] = xdgConfigHome;
        process.env["XDG_DATA_HOME"] = xdgDataHome;
        vi.resetModules();

        try {
            const { platform: reloadedPlatform } = await import("./platform");
            const { paths: linuxPaths } = reloadedPlatform;

            expect(linuxPaths.credentialDeniedHomePaths()).toEqual(
                expect.arrayContaining([
                    path.join(home, ".config", "gcloud"),
                    path.join(xdgConfigHome, "gcloud"),
                    path.join(home, ".local", "share", "keyrings"),
                    path.join(xdgDataHome, "keyrings")
                ])
            );

            expect(linuxPaths.credentialReadonlyHomePaths()).toEqual(
                expect.arrayContaining([
                    path.join(home, ".config", "gh", "hosts.yml"),
                    path.join(xdgConfigHome, "gh", "hosts.yml")
                ])
            );

            expect(linuxPaths.protectedHomeDirectories()).toEqual(
                expect.arrayContaining([path.join(home, ".config", "opencode"), path.join(xdgConfigHome, "opencode")])
            );
        } finally {
            restoreEnvironment("XDG_CONFIG_HOME", originalConfigHome);
            restoreEnvironment("XDG_DATA_HOME", originalDataHome);
            vi.resetModules();
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});

describe("platform paths Windows credential stores", () => {
    windowsOnly("protects Windows credential store directories", () => {
        const home = platform.paths.homeDirectory;
        const roamingAppData =
            typeof process.env["APPDATA"] === "string" && process.env["APPDATA"] !== ""
                ? process.env["APPDATA"]
                : path.join(home, "AppData", "Roaming");

        const localAppData =
            typeof process.env["LOCALAPPDATA"] === "string" && process.env["LOCALAPPDATA"] !== ""
                ? process.env["LOCALAPPDATA"]
                : path.join(home, "AppData", "Local");

        const denied = platform.paths.credentialDeniedHomePaths();

        expect(denied).toEqual(
            expect.arrayContaining([
                path.join(roamingAppData, "Microsoft", "Credentials"),
                path.join(roamingAppData, "Microsoft", "Protect"),
                path.join(roamingAppData, "Microsoft", "Vault"),
                path.join(roamingAppData, "Microsoft", "Crypto"),
                path.join(localAppData, "Microsoft", "Credentials"),
                path.join(localAppData, "Microsoft", "Vault"),
                path.join(localAppData, "Microsoft", "Crypto")
            ])
        );
    });
});

describe("platform paths OpenCode credentials", () => {
    supportedPlatform("protects OpenCode credential databases, sidecars, and legacy auth files", async () => {
        const fixture = createOpencodePathsFixture();

        try {
            await withOpencodeEnvironment(fixture.dataHome, fixture.overrideDatabase, (reloadedPlatform) => {
                const denied = reloadedPlatform.paths.credentialDeniedHomePaths();

                expect(denied).toEqual(
                    expect.arrayContaining([
                        path.join(fixture.dataDirectory, "auth.json"),
                        ...withSidecars(path.join(fixture.dataDirectory, "opencode.db")),
                        ...withSidecars(path.join(fixture.dataDirectory, "opencode-v1.db")),
                        ...withSidecars(path.join(fixture.dataDirectory, "opencode-custom.db")),
                        ...withSidecars(fixture.overrideDatabase),
                        path.join(fixture.defaultDataDirectory, "auth.json"),
                        ...withSidecars(path.join(fixture.defaultDataDirectory, "opencode.db"))
                    ])
                );

                expect(denied).not.toContain(fixture.dataDirectory);
                expect(denied).not.toContain(path.join(fixture.dataDirectory, "notes.txt"));
            });
        } finally {
            fs.rmSync(fixture.root, { force: true, recursive: true });
        }
    });

    supportedPlatform("resolves a relative OPENCODE_DB inside the OpenCode data directory", async () => {
        const fixture = createOpencodePathsFixture();
        const database = path.join(fixture.dataDirectory, "custom.db");

        try {
            await withOpencodeEnvironment(fixture.dataHome, "custom.db", (reloadedPlatform) => {
                const denied = reloadedPlatform.paths.credentialDeniedHomePaths();

                expect(denied).toEqual(expect.arrayContaining(withSidecars(database)));
            });
        } finally {
            fs.rmSync(fixture.root, { force: true, recursive: true });
        }
    });
});

describe("Linux shell command construction", () => {
    linuxOnly("builds quoted POSIX launch and process commands", () => {
        expect(
            platform.shell.buildLaunchCommand("/bin/sh", "/tmp/runtime dir/lxc-exec", "/tmp/runtime dir/job.json")
        ).toBe("exec '/tmp/runtime dir/lxc-exec' --config '/tmp/runtime dir/job.json'");

        expect(platform.shell.buildProcessCommandLine("/bin/bash", "echo hi")).toBe("/bin/bash -c 'echo hi'");
        expect(platform.shell.buildArgvCommandLine("/usr/bin/rg", ["--json", "pattern with space"])).toBe(
            "/usr/bin/rg --json 'pattern with space'"
        );
    });
});
