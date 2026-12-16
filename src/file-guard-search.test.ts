import {
    createDirectoryLink,
    createEvent,
    createFixture,
    createSearchEvent,
    setupGuard,
    windowsOnly
} from "./file-guard-test-helpers.js";
import { describe, expect, test } from "vitest";
import type { SandboxPathPolicy } from "./path-policy.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("file access guard search paths", () => {
    test("allows search paths that cannot reach denied directories", async () => {
        const fixture = createFixture();

        try {
            const searchDirectory = path.join(fixture.workspace, "src");

            fs.mkdirSync(searchDirectory);

            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);

            expect((await evaluate(createSearchEvent("grep", searchDirectory))).effect).toBe("allow");
            expect((await evaluate(createSearchEvent("glob", fixture.readonlyDirectory))).effect).toBe("allow");
            expect((await evaluate(createSearchEvent("grep", fixture.workspace))).effect).toBe("deny");
            expect((await evaluate(createSearchEvent("glob", fixture.outsideDirectory))).effect).toBe("deny");
            expect((await evaluate(createSearchEvent("grep", path.join(searchDirectory, "*")))).effect).toBe("deny");
            expect((await evaluate(createSearchEvent("grep", null))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("expands home-relative search paths before checking denied subtrees", async () => {
        const fixture = createFixture();
        const policy: SandboxPathPolicy = {
            ...fixture.policy,
            deniedPaths: [...fixture.policy.deniedPaths, path.join(os.homedir(), "file-guard-denied-test")]
        };

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, policy);

            expect((await evaluate(createSearchEvent("grep", "~"))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    windowsOnly("normalizes Windows drive shorthand in search paths", async () => {
        const fixture = createFixture();
        const policy: SandboxPathPolicy = {
            ...fixture.policy,
            deniedPaths: [...fixture.policy.deniedPaths, path.join(os.homedir(), "file-guard-denied-test")]
        };

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, policy);
            const drivePath = `/${os.homedir().replaceAll("\\", "/")}`;

            expect((await evaluate(createSearchEvent("grep", drivePath))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard search behavior configuration", () => {
    test("asks for approval on ordinary search policy violations when configured to ask", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "ask");
            const outside = await evaluate(createSearchEvent("grep", fixture.outsideDirectory));
            const workspace = await evaluate(createSearchEvent("glob", fixture.workspace));

            expect(outside.effect).toBe("ask");
            expect(outside.message).toContain("Sandbox approval required: search access");
            expect(workspace.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps unresolvable searches and runtime range searches denied when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const outside = await evaluate(createSearchEvent("grep", fixture.outsideDirectory));
            const deniedDirectory = await evaluate(createSearchEvent("grep", fixture.deniedDirectory));
            const workspace = await evaluate(createSearchEvent("grep", fixture.workspace));
            const wildcard = await evaluate(createSearchEvent("grep", path.join(fixture.workspace, "*")));
            const missing = await evaluate(createSearchEvent("glob", null));
            const envPrefixed = await evaluate(createSearchEvent("grep", "gpu:/work"));

            expect(outside.effect).toBe("allow");
            expect(outside.message).toBeUndefined();
            expect(deniedDirectory.effect).toBe("deny");
            expect(workspace.effect).toBe("deny");
            expect(wildcard.effect).toBe("deny");
            expect(missing.effect).toBe("deny");
            expect(envPrefixed.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard links and special resources", () => {
    test("follows directory links to their final target", async () => {
        const fixture = createFixture();

        try {
            createDirectoryLink(fixture.readonlyDirectory, path.join(fixture.workspace, "link-readonly"));
            createDirectoryLink(fixture.outsideDirectory, path.join(fixture.workspace, "link-outside"));
            createDirectoryLink(
                path.join(fixture.outsideDirectory, "missing-target"),
                path.join(fixture.workspace, "link-dangling")
            );

            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const readonlyLinkFile = path.join("link-readonly", "secret.txt");
            const outsideLinkFile = path.join("link-outside", "secret.txt");
            const danglingLinkFile = path.join("link-dangling", "new.txt");

            expect((await evaluate(createEvent("read", [readonlyLinkFile]))).effect).toBe("allow");
            expect((await evaluate(createEvent("edit", [readonlyLinkFile]))).effect).toBe("deny");
            expect((await evaluate(createEvent("read", [outsideLinkFile]))).effect).toBe("deny");
            expect((await evaluate(createEvent("edit", [danglingLinkFile]))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("ignores non-filesystem resources and unrelated actions", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const skillRead = await evaluate(createEvent("read", ["skill://sample/SKILL.md"]));
            const shell = await evaluate(createEvent("shell", [path.join(fixture.outsideDirectory, "anything")]));

            expect(skillRead.effect).toBe("allow");
            expect(shell.effect).toBe("allow");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("denies environment-prefixed paths", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const read = await evaluate(createEvent("read", ["gpu:/work/file.txt"]));
            const edit = await evaluate(createEvent("edit", ["wrk_test:/file.txt"]));
            const external = await evaluate(createEvent("external_directory", ["gpu:/work/*"], "ask"));
            const search = await evaluate(createSearchEvent("grep", "gpu:/work"));

            expect(read.effect).toBe("deny");
            expect(edit.effect).toBe("deny");
            expect(external.effect).toBe("deny");
            expect(search.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    windowsOnly("denies network and device namespace paths without resolving them", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const unc = await evaluate(createEvent("read", ["\\\\server\\share\\file.txt"]));
            const volume = await evaluate(
                createEvent("read", ["\\\\?\\Volume{00000000-0000-0000-0000-000000000000}\\file.txt"])
            );

            expect(unc.effect).toBe("deny");
            expect(volume.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
