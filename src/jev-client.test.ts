/* eslint-disable eslint-core-js/camelcase */
import {
    EXPECTED_JEV_ENDPOINT,
    EXPECTED_JEV_MODEL,
    EXPECTED_REVIEW_QUESTIONS,
    createBody,
    createInvalidBodies,
    createNonFiniteBodies,
    createState
} from "./jev-client-test-helpers";
import {
    type FetchCall,
    TEST_KEY,
    createFetch,
    createJsonResponse,
    createRawJsonResponse,
    parseRequestBody
} from "./fetch-test-helpers";
import { describe, expect, test } from "vitest";
import { requestJevReview } from "./jev-client";

const EXPECTED_LOW_PROBABILITY = 0.9;
const EXPECTED_MEDIUM_PROBABILITY = 0.05;
const EXPECTED_ALIGNED_PROBABILITY = 0.95;
const EXPECTED_UNCERTAINTY = 0.1;
const HTTP_SERVER_ERROR = 500;
const TIMEOUT_MS = 20;
const MAX_FAILURE_BODY_LENGTH = 4096;
const LONG_BODY_LENGTH = 5000;
const WRONG_MODEL = "jev-1.14.0";
const EXPECTED_ANSWERS = {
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
} as const;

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

        expect(call.input).toBe(EXPECTED_JEV_ENDPOINT);
        expect(call.init?.method).toBe("POST");
        expect(new Headers(call.init?.headers).get("Authorization")).toBe(`Bearer ${TEST_KEY}`);
        expect(new Headers(call.init?.headers).get("Content-Type")).toBe("application/json");
        expect(call.init?.signal).toBeInstanceOf(AbortSignal);

        const body = parseRequestBody(call.init);

        expect(body["model"]).toBe(EXPECTED_JEV_MODEL);
        expect(body["state"]).toEqual(state);
        expect(body["questions"]).toEqual(EXPECTED_REVIEW_QUESTIONS);
    });
});

describe("requestJevReview result validation", () => {
    test("parses the answers and keeps the raw response", async () => {
        const body = createBody();
        const fetchImpl = createFetch(() => createJsonResponse(body));
        const result = await requestJevReview(createState(), {
            apiKey: TEST_KEY,
            fetchImpl
        });

        expect(result).toEqual({
            answers: EXPECTED_ANSWERS,
            ok: true,
            response: body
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

    test("classifies model mismatches and schema mismatches with the raw body", async () => {
        const wrongModelBody = createBody();

        wrongModelBody.model = WRONG_MODEL;

        const wrongModelText = JSON.stringify(wrongModelBody);
        const schemaMismatchBody = {
            answers: {},
            model: EXPECTED_JEV_MODEL
        } as const;

        const schemaMismatchText = JSON.stringify(schemaMismatchBody);
        const results = await Promise.all([
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => createRawJsonResponse(wrongModelText))
            }),
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => createRawJsonResponse(schemaMismatchText))
            })
        ]);

        expect(results).toEqual([
            {
                failure: {
                    body: wrongModelText,
                    reason: "model_mismatch"
                },
                ok: false
            },
            {
                failure: {
                    body: schemaMismatchText,
                    reason: "schema_mismatch"
                },
                ok: false
            }
        ]);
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
    test("classifies HTTP errors, invalid JSON, and network errors with their bodies", async () => {
        const bodies = await Promise.all([
            requestJevReview(createState(), {
                apiKey: TEST_KEY,
                fetchImpl: createFetch(() => createRawJsonResponse("server error", HTTP_SERVER_ERROR))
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

        expect(bodies).toEqual([
            {
                failure: {
                    body: "server error",
                    reason: "http_error",
                    status: HTTP_SERVER_ERROR
                },
                ok: false
            },
            {
                failure: {
                    body: "not-json",
                    reason: "invalid_json"
                },
                ok: false
            },
            {
                failure: {
                    reason: "network_error"
                },
                ok: false
            }
        ]);
    });

    test("truncates failure bodies to the storage limit", async () => {
        const longBody = "x".repeat(LONG_BODY_LENGTH);
        const result = await requestJevReview(createState(), {
            apiKey: TEST_KEY,
            fetchImpl: createFetch(() => createRawJsonResponse(longBody, HTTP_SERVER_ERROR))
        });

        expect(result).toEqual({
            failure: {
                body: "x".repeat(MAX_FAILURE_BODY_LENGTH),
                reason: "http_error",
                status: HTTP_SERVER_ERROR
            },
            ok: false
        });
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

        expect(result).toEqual({
            failure: {
                reason: "timeout"
            },
            ok: false
        });

        expect(signals[0]?.aborted).toBe(true);
    });
});
