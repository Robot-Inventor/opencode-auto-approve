import { createEvent, createFixture, setupGuard } from "./file-guard-test-helpers";
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("file access guard hard link protection", () => {
    test("denies read and edit of files that have an extra hard link", async () => {
        const fixture = createFixture();

        try {
            const original = path.join(fixture.workspace, "config.json");
            const alias = path.join(fixture.workspace, "config-alias.txt");

            fs.writeFileSync(original, "{}", "utf8");
            fs.linkSync(original, alias);

            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const aliasRead = await evaluate(createEvent("read", [alias]));
            const aliasEdit = await evaluate(createEvent("edit", [alias]));
            const originalEdit = await evaluate(createEvent("edit", [original]));

            expect(aliasRead.effect).toBe("deny");
            expect(aliasRead.message).toContain("hard link");
            expect(aliasEdit.effect).toBe("deny");
            expect(aliasEdit.message).toContain("hard link");
            expect(originalEdit.effect).toBe("deny");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });

    test("keeps allowing files without extra hard links", async () => {
        const fixture = createFixture();

        try {
            const plain = path.join(fixture.workspace, "plain.txt");

            fs.writeFileSync(plain, "content", "utf8");

            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy, "allow");
            const read = await evaluate(createEvent("read", [plain]));
            const edit = await evaluate(createEvent("edit", [plain]));

            expect(read.effect).toBe("allow");
            expect(edit.effect).toBe("allow");

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
