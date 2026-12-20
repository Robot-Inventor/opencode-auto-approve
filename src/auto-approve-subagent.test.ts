import { createCompletedTool, createUserMessage } from "./review-context-test-helpers";
import { createEvent, createHarness, createSessionMessages } from "./auto-approve-test-helpers";
import { describe, expect, test } from "vitest";
import { parseRequestBody } from "./fetch-test-helpers";

describe("subagent approval", () => {
    test("reviews nested commands against root instructions and local tools only", async () => {
        const root = [
            createUserMessage("r1", "Clean the workspace"),
            {
                content: [createCompletedTool("r2", "ls", "root output")],
                id: "r3",
                type: "assistant"
            },
            createUserMessage("r4", "Only remove temp.txt")
        ] as const;

        const harness = createHarness({
            context: (id) => {
                if (id === "root") return Promise.resolve(root);
                if (id === "parent") return Promise.resolve([]);

                return Promise.resolve(createSessionMessages({ userText: "Delegated prompt" }));
            },
            getSession: (id) => {
                if (id === "root") return Promise.resolve({ id });

                return Promise.resolve({ id, parentID: id === "child" ? "parent" : "root" });
            }
        });

        await harness.register();

        const event = createEvent({ sessionID: "child" });

        await harness.callback()(event);

        expect(event.effect).toBe("allow");

        const [request] = harness.requests;

        if (!request) throw new Error("request was not sent");

        expect(parseRequestBody(request)).toMatchObject({
            state: {
                evidence: {
                    humanMessages: [
                        {
                            seq: 1,
                            text: "Clean the workspace"
                        },
                        {
                            seq: 3,
                            text: "Only remove temp.txt"
                        }
                    ],
                    priorTools: {
                        records: [
                            {
                                command: "dir",
                                output: "file.txt",
                                seq: 2
                            }
                        ]
                    }
                }
            }
        });

        expect(request.body).not.toContain("Delegated prompt");
        expect(request.body).not.toContain("root output");
    });
});

describe("subagent approval fallbacks", () => {
    test.each(["unavailable", "compacted", "forked", "empty", "reverting"])(
        "keeps approval manual when the root is %s",
        async (scenario) => {
            const harness = createHarness({
                context: (id) => {
                    if (id !== "root") return Promise.resolve(createSessionMessages());
                    if (scenario === "empty") return Promise.resolve([]);

                    const root = [createUserMessage("r1", "Check the workspace")];

                    if (scenario === "compacted") {
                        root.unshift({
                            id: "c",
                            status: "completed",
                            type: "compaction"
                        });
                    }

                    return Promise.resolve(root);
                },
                getSession: (id) => {
                    if (id !== "root") return Promise.resolve({ id, parentID: "root" });
                    if (scenario === "unavailable") return Promise.reject(new Error("Root unavailable"));

                    if (scenario === "reverting") {
                        return Promise.resolve({
                            id,
                            revert: {
                                messageID: "r1"
                            }
                        });
                    }

                    if (scenario === "forked") {
                        return Promise.resolve({
                            fork: {
                                sessionID: "original"
                            },
                            id
                        });
                    }

                    return Promise.resolve({ id });
                }
            });

            await harness.register();

            const event = createEvent();

            await harness.callback()(event);

            expect(event.effect).toBe("ask");
            expect(harness.requests).toEqual([]);
        }
    );
});
