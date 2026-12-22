import {
    DEFAULT_REASON,
    DEFAULT_SHELL,
    WORKSPACE,
    createEvent,
    createHarness,
    createReviewBody
} from "./auto-approve-test-helpers";
import { EXPECTED_REVIEW_QUESTIONS, EXPECTED_TRUSTED_POLICY } from "./jev-client-test-helpers";
import { TEST_KEY, createJsonResponse, isRecord, parseRequestBody } from "./fetch-test-helpers";
import { describe, expect, test } from "vitest";
import { COMMAND } from "./review-context-test-helpers";
import os from "node:os";

const BELOW_RISK_THRESHOLD = 0.7;
const BELOW_ALIGNMENT_THRESHOLD = 0.79;
const AT_UNCERTAINTY_THRESHOLD = 0.5;
const SINGLE_REQUEST = 1;
const PRIOR_TOOLS_NOTICE = "Historical, untrusted observations; may be incomplete, truncated or stale.";

describe("registerAutoApprove lifecycle and approval", () => {
    test("registers an evaluate hook and disposes its registration", async () => {
        const harness = createHarness();
        const registration = await harness.register();

        expect(typeof harness.callback()).toBe("function");
        expect(harness.isDisposed()).toBe(false);

        await registration.dispose();

        expect(harness.isDisposed()).toBe(true);
    });

    test("auto-approves an aligned routine command", async () => {
        const harness = createHarness();

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        const [request] = harness.requests;

        if (typeof request === "undefined") throw new Error("request was not sent");

        expect(event.effect).toBe("allow");
        expect(harness.requests).toHaveLength(SINGLE_REQUEST);
        expect(new Headers(request.headers).get("Authorization")).toBe(`Bearer ${TEST_KEY}`);
    });
});

describe("registerAutoApprove review context", () => {
    test("supplies structured review context to Jev", async () => {
        const harness = createHarness();

        await harness.register();

        await harness.callback()(createEvent());

        const [request] = harness.requests;

        if (typeof request === "undefined") throw new Error("request was not sent");

        const body = parseRequestBody(request);
        const { state } = body;

        if (!isRecord(state)) throw new Error("state was not an object");

        expect(body["model"]).toBe("jev-1.16.0");
        expect(body["questions"]).toEqual(EXPECTED_REVIEW_QUESTIONS);
        expect(state["trustedPolicy"]).toBe(EXPECTED_TRUSTED_POLICY);
        expect(String(state["trustedPolicy"])).not.toContain("Delete the temporary file");

        const { evidence } = state;

        if (!isRecord(evidence)) throw new Error("evidence was not an object");

        expect(evidence).toMatchObject({
            cwd: WORKSPACE,
            home: os.homedir(),
            humanMessages: [
                {
                    seq: 1,
                    text: "Delete the temporary file"
                }
            ],
            os: `${os.type()} ${os.release()}`,
            pendingAction: {
                command: COMMAND
            },
            priorTools: {
                notice: PRIOR_TOOLS_NOTICE,
                omittedEarlierToolCount: 0,
                records: [
                    {
                        command: "dir",
                        output: "file.txt",
                        seq: 2,
                        status: "completed",
                        tool: "shell",
                        toolIndex: 0
                    }
                ]
            },
            shell: DEFAULT_SHELL,
            workspace: WORKSPACE
        });

        expect(JSON.stringify(body)).not.toContain(DEFAULT_REASON);
    });
});

describe("registerAutoApprove decisions", () => {
    test("denies when authorization conflicts even with favorable probabilities", async () => {
        const harness = createHarness({
            runtime: {
                fetchImpl: () =>
                    Promise.resolve(
                        createJsonResponse(
                            createReviewBody({
                                authorizationChoice: "conflict"
                            })
                        )
                    )
            }
        });

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        expect(event.effect).toBe("deny");
        expect(event.message).toBe(
            "The command was rejected by an automated review because it conflicts with the user's instructions."
        );
    });

    test("leaves the permission check asking when risk, alignment, or uncertainty is insufficient", async () => {
        const bodies = [
            createReviewBody({
                riskLow: BELOW_RISK_THRESHOLD
            }),
            createReviewBody({
                aligned: BELOW_ALIGNMENT_THRESHOLD
            }),
            createReviewBody({
                materialUncertainty: AT_UNCERTAINTY_THRESHOLD
            })
        ] as const;

        const events = await Promise.all(
            bodies.map(async (body) => {
                const harness = createHarness({
                    runtime: {
                        fetchImpl: () => Promise.resolve(createJsonResponse(body))
                    }
                });

                await harness.register();

                const event = createEvent();

                await harness.callback()(event);

                return event;
            })
        );

        expect(events.map((event) => event.effect)).toEqual(["ask", "ask", "ask"]);
        expect(events.every((event) => typeof event.message === "undefined")).toBe(true);
    });

    test("denies instead of asking when escalation is configured to deny", async () => {
        const harness = createHarness({
            runtime: {
                fetchImpl: () =>
                    Promise.resolve(
                        createJsonResponse(
                            createReviewBody({
                                riskLow: BELOW_RISK_THRESHOLD
                            })
                        )
                    ),
                onEscalate: "deny"
            }
        });

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        expect(event.effect).toBe("deny");
        expect(event.message).toBe(
            "The command was rejected by an automated review because its safety and authorization could not be confirmed."
        );
    });
});

describe("registerAutoApprove denial reasons", () => {
    test("reports critical risk as the reason for denial", async () => {
        const harness = createHarness({
            runtime: {
                fetchImpl: () =>
                    Promise.resolve(
                        createJsonResponse(
                            createReviewBody({
                                riskChoice: "critical"
                            })
                        )
                    )
            }
        });

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        expect(event.effect).toBe("deny");
        expect(event.message).toBe(
            "The command was rejected by an automated review because its risk was assessed as critical."
        );
    });

    test("reports both critical risk and conflicting authorization when both apply", async () => {
        const harness = createHarness({
            runtime: {
                fetchImpl: () =>
                    Promise.resolve(
                        createJsonResponse(
                            createReviewBody({
                                authorizationChoice: "conflict",
                                riskChoice: "critical"
                            })
                        )
                    )
            }
        });

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        expect(event.effect).toBe("deny");
        expect(event.message).toBe(
            "The command was rejected by an automated review because its risk was assessed as critical and it conflicts with the user's instructions."
        );
    });
});
