import { createEvent, createFixture, setupGuard } from "./file-guard-test-helpers.js";
import { describe, expect, test } from "vitest";
import type { SandboxPathPolicy } from "./path-policy.js";
import path from "node:path";

describe("file access guard scopes", () => {
    test("keeps existing permission effects for paths inside the sandbox", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const read = await evaluate(createEvent("read", ["file.txt"], "ask"));
            const edit = await evaluate(createEvent("edit", ["new.txt"]));

            expect(read.effect).toBe("ask");
            expect(read.message).toBeUndefined();
            expect(edit.effect).toBe("allow");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("denies out-of-scope paths, readonly writes, and denied paths", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const readonlyFile = path.join(fixture.readonlyDirectory, "secret.txt");
            const outsideFile = path.join(fixture.outsideDirectory, "secret.txt");
            const deniedFile = path.join(fixture.deniedDirectory, "secret.txt");
            const readonlyRead = await evaluate(createEvent("read", [readonlyFile]));
            const readonlyEdit = await evaluate(createEvent("edit", [readonlyFile]));
            const outsideRead = await evaluate(createEvent("read", [outsideFile]));
            const outsideEdit = await evaluate(createEvent("edit", [outsideFile]));
            const deniedRead = await evaluate(createEvent("read", [deniedFile]));

            expect(readonlyRead.effect).toBe("allow");
            expect(readonlyEdit.effect).toBe("deny");
            expect(readonlyEdit.message).toContain("write access");
            expect(outsideRead.effect).toBe("deny");
            expect(outsideRead.message).toContain("read access");
            expect(outsideEdit.effect).toBe("deny");
            expect(deniedRead.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("denies a request when any resource is outside the sandbox", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const result = await evaluate(
                createEvent("edit", ["file.txt", path.join(fixture.outsideDirectory, "secret.txt")])
            );

            expect(result.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard external directories", () => {
    test("guards external_directory requests against readable sandbox paths", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);
            const workspacePattern = `${fixture.workspace.replaceAll("\\", "/")}/*`;
            const readonlyPattern = `${fixture.readonlyDirectory.replaceAll("\\", "/")}/*`;
            const outsidePattern = `${fixture.outsideDirectory.replaceAll("\\", "/")}/*`;
            const deniedPattern = `${fixture.deniedDirectory.replaceAll("\\", "/")}/*`;

            expect((await evaluate(createEvent("external_directory", [workspacePattern], "ask"))).effect).toBe("ask");
            expect((await evaluate(createEvent("external_directory", [readonlyPattern], "ask"))).effect).toBe("ask");
            expect((await evaluate(createEvent("external_directory", [outsidePattern], "ask"))).effect).toBe("deny");
            expect((await evaluate(createEvent("external_directory", [deniedPattern], "ask"))).effect).toBe("deny");
            expect((await evaluate(createEvent("external_directory", ["*"], "ask"))).effect).toBe("ask");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("allows the external boundary for a readonly file path", async () => {
        const fixture = createFixture();
        const readonlyFile = path.join(fixture.outsideDirectory, "allowed.txt");
        const policy: SandboxPathPolicy = {
            ...fixture.policy,
            readonlyPaths: [readonlyFile]
        };

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, policy);
            const parentPattern = `${fixture.outsideDirectory.replaceAll("\\", "/")}/*`;

            expect((await evaluate(createEvent("external_directory", [parentPattern], "ask"))).effect).toBe("ask");
            expect((await evaluate(createEvent("read", [readonlyFile]))).effect).toBe("allow");
            expect((await evaluate(createEvent("edit", [readonlyFile]))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("applies the configured behavior to external_directory policy violations", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const outsidePattern = `${fixture.outsideDirectory.replaceAll("\\", "/")}/*`;
            const deniedPattern = `${fixture.deniedDirectory.replaceAll("\\", "/")}/*`;
            const wildcardPattern = `${fixture.outsideDirectory.replaceAll("\\", "/")}/*/secret.txt`;
            const outside = await evaluate(createEvent("external_directory", [outsidePattern], "ask"));
            const denied = await evaluate(createEvent("external_directory", [deniedPattern]));
            const wildcard = await evaluate(createEvent("external_directory", [wildcardPattern]));

            expect(outside.effect).toBe("ask");
            expect(outside.message).toBeUndefined();
            expect(denied.effect).toBe("deny");
            expect(denied.message).toContain("Blocked by sandbox");
            expect(wildcard.effect).toBe("deny");
            expect(wildcard.message).toContain("Blocked by sandbox");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard session location", () => {
    test("blocks changing the working directory", async () => {
        const fixture = createFixture();

        try {
            const { attemptCd, registration } = await setupGuard(fixture.workspace, fixture.policy);

            expect(attemptCd).toThrow("Blocked by sandbox");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("resolves relative paths from the session location", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, moveSession, registration } = await setupGuard(fixture.workspace, fixture.policy);

            moveSession(fixture.readonlyDirectory);

            expect((await evaluate(createEvent("read", ["secret.txt"]))).effect).toBe("allow");
            expect((await evaluate(createEvent("edit", ["secret.txt"]))).effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
