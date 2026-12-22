import {
    DEFAULT_SHELL,
    type HarnessOptions,
    type TestPermissionEvent,
    WORKSPACE,
    createEvent,
    createHarness,
    createReviewBody,
    createSessionMessages
} from "./auto-approve-test-helpers";
import { describe, expect, test } from "vitest";
import { COMMAND } from "./review-context-test-helpers";
import { EXPECTED_JEV_MODEL } from "./jev-client-test-helpers";
import { createJsonResponse } from "./fetch-test-helpers";

interface PermissionRun {
    event: TestPermissionEvent;
    fetchCalls: number;
}

const HTTP_SERVER_ERROR = 500;
const SINGLE_FETCH = 1;
const NO_REQUESTS = 0;
const EXPECTED_ASKS = ["ask", "ask", "ask"] as const;
const EXPECTED_DENIES = ["deny", "deny", "deny", "deny"] as const;
const ESCALATION_DENIAL_MESSAGE =
    "The command was rejected by an automated review because its safety and authorization could not be confirmed.";

const runPermission = async (options: HarnessOptions = {}): Promise<PermissionRun> => {
    const harness = createHarness(options);

    await harness.register();

    const event = createEvent();

    await harness.callback()(event);

    return {
        event,
        fetchCalls: harness.requests.length
    };
};

describe("auto-approve network and response fallbacks", () => {
    test("falls back to user confirmation on HTTP errors, invalid responses, and network errors", async () => {
        const runs = await Promise.all([
            runPermission({
                runtime: {
                    fetchImpl: () => Promise.resolve(createJsonResponse(createReviewBody(), HTTP_SERVER_ERROR))
                }
            }),
            runPermission({
                runtime: {
                    fetchImpl: () =>
                        Promise.resolve(
                            createJsonResponse({
                                answers: {},
                                model: EXPECTED_JEV_MODEL
                            })
                        )
                }
            }),
            runPermission({
                runtime: {
                    fetchImpl: () => Promise.reject(new Error("network down"))
                }
            })
        ]);

        expect(runs.map((run) => run.event.effect)).toEqual(EXPECTED_ASKS);
        expect(runs.every((run) => run.fetchCalls === SINGLE_FETCH)).toBe(true);
        expect(runs.every((run) => typeof run.event.message === "undefined")).toBe(true);
    });
});

describe("auto-approve escalation denial on review failures", () => {
    test("denies network and response failures when onEscalate is deny", async () => {
        const runs = await Promise.all([
            runPermission({
                runtime: {
                    fetchImpl: () => Promise.resolve(createJsonResponse(createReviewBody(), HTTP_SERVER_ERROR)),
                    onEscalate: "deny"
                }
            }),
            runPermission({
                runtime: {
                    fetchImpl: () => Promise.reject(new Error("network down")),
                    onEscalate: "deny"
                }
            }),
            runPermission({
                context: () => Promise.reject(new Error("context unavailable")),
                runtime: {
                    onEscalate: "deny"
                }
            }),
            runPermission({
                messages: createSessionMessages().filter((message) => message.id !== "m_target"),
                runtime: {
                    onEscalate: "deny"
                }
            })
        ]);

        expect(runs.map((run) => run.event.effect)).toEqual(EXPECTED_DENIES);
        expect(runs.every((run) => run.event.message === ESCALATION_DENIAL_MESSAGE)).toBe(true);
    });
});

describe("auto-approve context and detail fallbacks", () => {
    test("falls back when session context fails or cannot be built", async () => {
        const compacted = [
            {
                id: "m0",
                status: "completed",
                type: "compaction"
            },
            ...createSessionMessages()
        ] as const;

        const runs = await Promise.all([
            runPermission({
                context: () => Promise.reject(new Error("context unavailable"))
            }),
            runPermission({
                messages: compacted
            }),
            runPermission({
                messages: createSessionMessages().filter((message) => message.id !== "m_target")
            })
        ]);

        expect(runs.map((run) => run.event.effect)).toEqual(EXPECTED_ASKS);
        expect(runs.every((run) => run.fetchCalls === NO_REQUESTS)).toBe(true);
        expect(runs.every((run) => typeof run.event.message === "undefined")).toBe(true);
    });

    test("does not review when the token is missing", async () => {
        const run = await runPermission({
            runtime: {
                apiKey: ""
            }
        });

        expect(run.event.effect).toBe("ask");
        expect(run.fetchCalls).toBe(NO_REQUESTS);
    });

    test("does not review when execution details are missing or mismatched", async () => {
        const missingShell = createEvent({
            metadata: {
                command: COMMAND,
                workdir: WORKSPACE
            }
        });

        const relativeWorkdir = createEvent({
            metadata: {
                command: COMMAND,
                shell: DEFAULT_SHELL,
                workdir: "relative",
                workspace: WORKSPACE
            }
        });

        const withoutSource = createEvent();

        Reflect.deleteProperty(withoutSource, "source");

        const events: TestPermissionEvent[] = [
            missingShell,
            createEvent({
                resources: ["echo other"]
            }),
            relativeWorkdir,
            withoutSource
        ];

        const harness = createHarness();

        await harness.register();

        await Promise.all(
            events.map(async (event) => {
                await harness.callback()(event);
            })
        );

        expect(events.every((event) => event.effect === "ask")).toBe(true);
        expect(harness.requests).toHaveLength(NO_REQUESTS);
    });
});

describe("auto-approve existing permission effects", () => {
    test("does not override existing allow or deny effects or review other actions", async () => {
        const events = [
            createEvent({
                effect: "allow"
            }),
            createEvent({
                effect: "deny"
            }),
            createEvent({
                action: "shell"
            })
        ] as const;

        const harness = createHarness();

        await harness.register();

        const originalEffects = events.map((event) => event.effect);

        await Promise.all(
            events.map(async (event) => {
                await harness.callback()(event);
            })
        );

        expect(events.map((event) => event.effect)).toEqual(originalEffects);
        expect(harness.requests).toHaveLength(NO_REQUESTS);
    });
});
