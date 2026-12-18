/* eslint-disable eslint-core-js/camelcase */
import {
    type FetchCall,
    TEST_KEY,
    createFetch,
    createJsonResponse,
    createRawJsonResponse,
    parseRequestBody
} from "./fetch-test-helpers";
import { JEV_ENDPOINT, JEV_MODEL, REVIEW_QUESTIONS } from "./jev-policy";
import { createBody, createInvalidBodies, createNonFiniteBodies, createState } from "./jev-client-test-helpers";
import { describe, expect, test } from "vitest";
import { requestJevReview } from "./jev-client";

const EXPECTED_LOW_PROBABILITY = 0.9;
const EXPECTED_MEDIUM_PROBABILITY = 0.05;
const EXPECTED_ALIGNED_PROBABILITY = 0.95;
const EXPECTED_UNCERTAINTY = 0.1;
const HTTP_SERVER_ERROR = 500;
const TIMEOUT_MS = 20;

describe("requestJevReview transport", () => {
    test("sends the pinned model, state, and questions with bearer authentication", async () => {
        const calls: FetchCall[] = [];
        const fetchImpl = createFetch(() => createJsonResponse(createBody()), calls);
        const state = createState();

        await requestJevReview(state, {
            apiKey: TEST_KEY,
            fetchImpl
        });

        const [call] = calls;

        if (typeof call === "undefined") throw new Error("fetch was not called");

        expect(call.input).toBe(JEV_ENDPOINT);
        expect(call.init?.method).toBe("POST");
        expect(new Headers(call.init?.headers).get("Authorization")).toBe(`Bearer ${TEST_KEY}`);
        expect(new Headers(call.init?.headers).get("Content-Type")).toBe("application/json");
        expect(call.init?.signal).toBeInstanceOf(AbortSignal);

        const body = parseRequestBody(call.init);

        expect(body["model"]).toBe(JEV_MODEL);
        expect(body["state"]).toEqual(state);
        expect(body["questions"]).toEqual(REVIEW_QUESTIONS);
    });
});

describe("requestJevReview result validation", () => {
    test("parses the answers from a valid response", async () => {
        const fetchImpl = createFetch(() => createJsonResponse(createBody()));
        const result = await requestJevReview(createState(), {
            apiKey: TEST_KEY,
            fetchImpl
        });

        expect(result).toEqual({
            answers: {
                authorization: {
                    choice: "aligned",
                    probabilities: {
                        aligned: EXPECTED_ALIGNED_PROBABILITY
                    },
                    type: "choice"
                },
                material_uncertainty: {
                    noul: EXPECTED_UNCERTAINTY,
                    type: "noul"
                },
                risk: {
                    choice: "low",
                    probabilities: {
                        low: EXPECTED_LOW_PROBABILITY,
                        medium: EXPECTED_MEDIUM_PROBABILITY
                    },
                    type: "choice"
                }
            },
            ok: true
        });
    });

    test("rejects mismatched models, missing answers, invalid choices, and invalid probabilities", async () => {
        const bodies = createInvalidBodies();

        await Promise.all(
            bodies.map(async (body) => {
                const fetchImpl = createFetch(() => createJsonResponse(body));
                const result = await requestJevReview(createState(), {
                    apiKey: TEST_KEY,
                    fetchImpl
                });

                expect(result.ok).toBe(false);
            })
        );
    });

    test("rejects non-finite numeric values", async () => {
        const bodies = createNonFiniteBodies();

        await Promise.all(
            bodies.map(async (body) => {
                const fetchImpl = createFetch(() => createRawJsonResponse(body));
                const result = await requestJevReview(createState(), {
                    apiKey: TEST_KEY,
                    fetchImpl
                });

                expect(result.ok).toBe(false);
            })
        );
    });
});

describe("requestJevReview failures", () => {
    test("fails closed on HTTP errors, invalid JSON, and network errors", async () => {
        const results = await Promise.all([
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => createJsonResponse(createBody(), HTTP_SERVER_ERROR))
            }),
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => createRawJsonResponse("not-json"))
            }),
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => Promise.reject(new Error("network down")))
            })
        ]);

        expect(results.map((result) => result.ok)).toEqual([false, false, false]);
    });

    test("aborts the request when the timeout expires", async () => {
        const signals: Array<AbortSignal | null> = [];
        const fetchImpl = createFetch(
            (init) =>
                new Promise<Response>((_resolve, reject) => {
                    signals.push(init?.signal ?? null);
                    init?.signal?.addEventListener(
                        "abort",
                        () => {
                            reject(new Error("aborted"));
                        },
                        {
                            once: true
                        }
                    );
                })
        );

        const result = await requestJevReview(createState(), {
            apiKey: TEST_KEY,
            fetchImpl,
            timeoutMs: TIMEOUT_MS
        });

        expect(result.ok).toBe(false);
        expect(signals[0]?.aborted).toBe(true);
    });
});
