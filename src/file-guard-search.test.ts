import { createFixture, createSearchEvent, setupGuard } from "./file-guard-test-helpers.js";
import { describe, expect, test } from "vitest";
import path from "node:path";

describe("file access guard search actions", () => {
    test("leaves grep and glob permission events to OpenCode and the sandbox", async () => {
        const fixture = createFixture();

        try {
            const { evaluate, registration } = await setupGuard(fixture.workspace, fixture.policy);

            const outside = await evaluate(createSearchEvent("grep", fixture.outsideDirectory));
            const denied = await evaluate(createSearchEvent("glob", fixture.deniedDirectory));
            const wildcard = await evaluate(createSearchEvent("grep", path.join(fixture.workspace, "*")));
            const missingMetadata = await evaluate(createSearchEvent("glob", null));
            const asked = await evaluate(createSearchEvent("grep", fixture.outsideDirectory, "ask"));

            expect(outside.effect).toBe("allow");
            expect(outside.message).toBeUndefined();
            expect(denied.effect).toBe("allow");
            expect(denied.message).toBeUndefined();
            expect(wildcard.effect).toBe("allow");
            expect(wildcard.message).toBeUndefined();
            expect(missingMetadata.effect).toBe("allow");
            expect(missingMetadata.message).toBeUndefined();
            expect(asked.effect).toBe("ask");
            expect(asked.message).toBeUndefined();

            await registration.dispose();
        } finally {
            fixture.cleanup();
        }
    });
});
