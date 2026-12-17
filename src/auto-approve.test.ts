import { DEFAULT_SHELL, WORKSPACE, createEvent, createHarness, createReviewBody } from "./auto-approve-test-helpers";
import { REVIEW_QUESTIONS, TRUSTED_POLICY } from "./jev-policy";
import { TEST_KEY, createJsonResponse, isRecord, parseRequestBody } from "./fetch-test-helpers";
import { describe, expect, test } from "vitest";
import { COMMAND } from "./review-context-test-helpers";
import { PRIOR_TOOLS_NOTICE } from "./review-context";
import os from "node:os";

const BELOW_ALLOW_SCORE = 0.79;
const SINGLE_REQUEST = 1;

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
        expect(body["questions"]).toEqual(REVIEW_QUESTIONS);
        expect(state["trustedPolicy"]).toBe(TRUSTED_POLICY);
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
    });
});

describe("registerAutoApprove decisions", () => {
    test("denies when the strict decision is deny even if outcome says allow", async () => {
        const harness = createHarness({
            runtime: {
                fetchImpl: () =>
                    Promise.resolve(
                        createJsonResponse(
                            createReviewBody({
                                outcome: "allow",
                                scope: "conflict"
                            })
                        )
                    )
            }
        });

        await harness.register();

        const event = createEvent();

        await harness.callback()(event);

        expect(event.effect).toBe("deny");
        expect(event.message).toBe("Denied by Jev policy review.");
    });

    test("leaves the permission check asking when Jev escalates or the allow score is low", async () => {
        const bodies = [
            createReviewBody({
                outcome: "escalate"
            }),
            createReviewBody({
                allowScore: BELOW_ALLOW_SCORE,
                outcome: "allow"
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

        expect(events.map((event) => event.effect)).toEqual(["ask", "ask"]);
        expect(events.every((event) => typeof event.message === "undefined")).toBe(true);
    });
});
