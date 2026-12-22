import {
    type Harness,
    type HarnessOptions,
    createEvent,
    createHarness,
    createReviewBody,
    createSessionMessages
} from "./auto-approve-test-helpers";
import { createJsonResponse, createRawJsonResponse } from "./fetch-test-helpers";
import { describe, expect, test } from "vitest";
import { EXPECTED_JEV_MODEL } from "./jev-client-test-helpers";
import type { SessionContextMessage } from "./review-context";

const SESSION_ID = "ses_1";
const TOOL_CALL_ID = "call_target";
const HTTP_SERVER_ERROR = 500;
const BELOW_RISK_THRESHOLD = 0.7;
const NO_REQUESTS = 0;

const runSingleEvent = async (options: HarnessOptions = {}): Promise<Harness> => {
    const harness = createHarness(options);

    await harness.register();
    await harness.callback()(createEvent());

    return harness;
};

describe("auto-approve review logging", () => {
    test("records the raw response and derived decision for allow, deny, and escalate", async () => {
        const cases = [
            {
                body: createReviewBody(),
                decision: "allow",
                effect: "allow"
            },
            {
                body: createReviewBody({
                    authorizationChoice: "conflict"
                }),
                decision: "deny",
                effect: "deny"
            },
            {
                body: createReviewBody({
                    riskLow: BELOW_RISK_THRESHOLD
                }),
                decision: "escalate",
                effect: "ask"
            }
        ] as const;

        const runs = await Promise.all(
            cases.map(async (item) => {
                const harness = createHarness({
                    runtime: {
                        fetchImpl: () => Promise.resolve(createJsonResponse(item.body))
                    }
                });

                await harness.register();

                const event = createEvent();

                await harness.callback()(event);

                return {
                    event,
                    expected: item,
                    record: harness.reviewLog.take(SESSION_ID, TOOL_CALL_ID)
                };
            })
        );

        for (const run of runs) {
            expect(run.event.effect).toBe(run.expected.effect);
            expect(run.record).toEqual({
                decision: run.expected.decision,
                ok: true,
                response: run.expected.body
            });
        }
    });

    test("does not record when no review is attempted", async () => {
        const harness = createHarness({
            runtime: {
                apiKey: ""
            }
        });

        await harness.register();

        const events = [
            createEvent(),
            createEvent({
                effect: "allow"
            }),
            createEvent({
                action: "shell"
            })
        ] as const;

        await Promise.all(
            events.map(async (event) => {
                await harness.callback()(event);
            })
        );

        expect(harness.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toBeUndefined();
    });
});

describe("auto-approve skipped review logging", () => {
    test("does not record when execution details or source are invalid", async () => {
        const harness = createHarness();

        await harness.register();

        const withoutSource = createEvent();

        Reflect.deleteProperty(withoutSource, "source");

        const events = [
            createEvent({
                metadata: {}
            }),
            createEvent({
                metadata: {
                    command: "del temp.txt",
                    shell: "sh",
                    workdir: "relative"
                }
            }),
            withoutSource
        ] as const;

        await Promise.all(
            events.map(async (event) => {
                await harness.callback()(event);
            })
        );

        expect(harness.requests).toHaveLength(NO_REQUESTS);
        expect(harness.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toBeUndefined();
    });
});

describe("auto-approve review failure logging", () => {
    test("records failures with their reason, status, and raw body", async () => {
        const httpError = await runSingleEvent({
            runtime: {
                fetchImpl: () => Promise.resolve(createRawJsonResponse("server error", HTTP_SERVER_ERROR))
            }
        });

        const invalidBody = {
            answers: {},
            model: EXPECTED_JEV_MODEL
        } as const;

        const schemaMismatch = await runSingleEvent({
            runtime: {
                fetchImpl: () => Promise.resolve(createJsonResponse(invalidBody))
            }
        });

        const contextFailure = await runSingleEvent({
            context: () => Promise.reject(new Error("context unavailable"))
        });

        const compacted = [
            {
                id: "m0",
                status: "completed",
                type: "compaction"
            },
            ...createSessionMessages()
        ] as const;

        const compactedContext = await runSingleEvent({
            messages: compacted
        });

        expect(httpError.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toEqual({
            failure: {
                body: "server error",
                reason: "http_error",
                status: HTTP_SERVER_ERROR
            },
            ok: false
        });

        expect(schemaMismatch.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toEqual({
            failure: {
                body: JSON.stringify(invalidBody),
                reason: "schema_mismatch"
            },
            ok: false
        });

        expect(contextFailure.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toEqual({
            failure: {
                detail: "unavailable",
                reason: "context_error"
            },
            ok: false
        });

        expect(compactedContext.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toEqual({
            failure: {
                detail: "compacted",
                reason: "context_error"
            },
            ok: false
        });
    });

    test("records a context error when the evidence builder throws", async () => {
        const malformedMessages = [
            {
                content: "not-an-array",
                id: "m_target",
                type: "assistant"
            }
        ] as unknown as SessionContextMessage[];

        const harness = await runSingleEvent({
            messages: malformedMessages
        });

        expect(harness.reviewLog.take(SESSION_ID, TOOL_CALL_ID)).toEqual({
            failure: {
                detail: "invalid_context",
                reason: "context_error"
            },
            ok: false
        });
    });
});
