import { createEvent, createFixture, setupGuard } from "./file-guard-test-helpers.js";
import { describe, expect, test } from "vitest";
import type { SandboxPathPolicy } from "./path-policy.js";
import path from "node:path";

const windowsOnly = process.platform === "win32" ? test : test.skip;

describe("file access guard unpermitted path behavior", () => {
    test("asks for approval on ordinary policy violations when configured to ask", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "ask");
            const readonlyFile = path.join(fixture.readonlyDirectory, "secret.txt");
            const outsideFile = path.join(fixture.outsideDirectory, "secret.txt");
            const deniedFile = path.join(fixture.deniedDirectory, "secret.txt");
            const outsideRead = await evaluate(createEvent("read", [outsideFile]));
            const readonlyEdit = await evaluate(createEvent("edit", [readonlyFile]));
            const deniedRead = await evaluate(createEvent("read", [deniedFile]));
            const envPrefixed = await evaluate(createEvent("read", ["gpu:/work/file.txt"]));

            expect(outsideRead.effect).toBe("ask");
            expect(outsideRead.message).toContain("Sandbox approval required: read access");
            expect(readonlyEdit.effect).toBe("ask");
            expect(readonlyEdit.message).toContain("Sandbox approval required: write access");
            expect(deniedRead.effect).toBe("deny");
            expect(deniedRead.message).toContain("Blocked by sandbox");
            expect(envPrefixed.effect).toBe("deny");
            expect(envPrefixed.message).toContain("Blocked by sandbox");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps OpenCode denials when configured to ask", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "ask");
            const outsideFile = path.join(fixture.outsideDirectory, "secret.txt");
            const result = await evaluate(createEvent("read", [outsideFile], "deny"));
            const asked = await evaluate(createEvent("read", [outsideFile], "ask"));

            expect(result.effect).toBe("deny");
            expect(result.message).toBeUndefined();
            expect(asked.effect).toBe("ask");
            expect(asked.message).toContain("Sandbox approval required: read access");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard allow behavior", () => {
    test("leaves ordinary read, edit, and search policy violations to OpenCode when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const readonlyFile = path.join(fixture.readonlyDirectory, "secret.txt");
            const outsideFile = path.join(fixture.outsideDirectory, "secret.txt");
            const allowedRead = await evaluate(createEvent("read", ["file.txt"]));
            const outsideRead = await evaluate(createEvent("read", [outsideFile]));
            const outsideAsk = await evaluate(createEvent("edit", [outsideFile], "ask"));
            const outsideDeny = await evaluate(createEvent("read", [outsideFile], "deny"));
            const readonlyEdit = await evaluate(createEvent("edit", [readonlyFile]));

            expect(allowedRead.effect).toBe("allow");
            expect(outsideRead.effect).toBe("allow");
            expect(outsideRead.message).toBeUndefined();
            expect(outsideAsk.effect).toBe("ask");
            expect(outsideAsk.message).toBeUndefined();
            expect(outsideDeny.effect).toBe("deny");
            expect(outsideDeny.message).toBeUndefined();
            expect(readonlyEdit.effect).toBe("allow");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps runtime directory access denied when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const deniedFile = path.join(fixture.deniedDirectory, "secret.txt");
            const deniedPattern = `${fixture.deniedDirectory.replaceAll("\\", "/")}/*`;
            const deniedRead = await evaluate(createEvent("read", [deniedFile]));
            const deniedExternal = await evaluate(createEvent("external_directory", [deniedPattern]));

            expect(deniedRead.effect).toBe("deny");
            expect(deniedRead.message).toContain("Blocked by sandbox");
            expect(deniedExternal.effect).toBe("deny");
            expect(deniedExternal.message).toContain("Blocked by sandbox");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps write-protected config paths denied when configured to allow", async () => {
        const fixture = createFixture();
        const policy: SandboxPathPolicy = {
            ...fixture.policy,
            writeProtectedPaths: [fixture.readonlyDirectory]
        };

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, policy, "allow");
            const configFile = path.join(fixture.readonlyDirectory, "config.json");
            const read = await evaluate(createEvent("read", [configFile]));
            const edit = await evaluate(createEvent("edit", [configFile]));

            expect(read.effect).toBe("allow");
            expect(edit.effect).toBe("deny");
            expect(edit.message).toContain("Blocked by sandbox");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard denial priority", () => {
    test("prioritizes hard denials over earlier soft denials in multi-resource requests", async () => {
        const fixture = createFixture();

        try {
            const askGuard = await setupGuard(fixture.workspace, fixture.policy, "ask");
            const allowGuard = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const outsideFile = path.join(fixture.outsideDirectory, "secret.txt");
            const deniedFile = path.join(fixture.deniedDirectory, "secret.txt");
            const resources = [outsideFile, deniedFile] as const;
            const asked = await askGuard.evaluate(createEvent("edit", [...resources]));
            const allowed = await allowGuard.evaluate(createEvent("edit", [...resources]));

            expect(asked.effect).toBe("deny");
            expect(asked.message).toContain("Blocked by sandbox");
            expect(allowed.effect).toBe("deny");
            expect(allowed.message).toContain("Blocked by sandbox");

            await askGuard.registration.dispose();
            await allowGuard.registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});

describe("file access guard verification failures", () => {
    test("keeps verification failures denied when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, moveSession, registration } = await setupGuard(
                fixture.workspace,
                fixture.policy,
                "allow"
            );

            moveSession("relative-directory");

            const result = await evaluate(createEvent("read", ["file.txt"]));

            expect(result.effect).toBe("deny");
            expect(result.message).toContain("unable to verify");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps session lookup failures denied when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, failSessionLookup, registration } = await setupGuard(
                fixture.workspace,
                fixture.policy,
                "allow"
            );

            failSessionLookup();

            const result = await evaluate(createEvent("read", ["file.txt"]));

            expect(result.effect).toBe("deny");
            expect(result.message).toContain("unable to verify");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    windowsOnly("keeps path resolution exceptions denied when configured to allow", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const result = await evaluate(
                createEvent("read", ["\\\\?\\Volume{00000000-0000-0000-0000-000000000000}\\file.txt"])
            );

            expect(result.effect).toBe("deny");
            expect(result.message).toContain("unable to verify");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
