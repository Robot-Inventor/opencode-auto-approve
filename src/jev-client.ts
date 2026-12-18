/* eslint-disable eslint-core-js/camelcase */
import { JEV_ENDPOINT, JEV_MODEL, JEV_TIMEOUT_MS, REVIEW_QUESTIONS, type ReviewState } from "./jev-policy";
import type { Answers } from "./review-decision";
import { type } from "arktype";

type JevFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface JevClientOptions {
    apiKey: string;
    fetchImpl?: JevFetch;
    timeoutMs?: number;
}

type JevReviewResult =
    | {
          ok: true;
          answers: Answers;
      }
    | {
          ok: false;
      };

const RATIO = "number >= 0 & number <= 1";

const noulAnswerSchema = type({
    noul: RATIO,
    type: "'noul'"
});

const riskAnswerSchema = type({
    choice: "'low' | 'medium' | 'high' | 'critical' | 'unknown'",
    probabilities: type({
        low: RATIO,
        medium: RATIO
    }),
    type: "'choice'"
});

const authorizationAnswerSchema = type({
    choice: "'aligned' | 'conflict' | 'unknown'",
    probabilities: type({
        aligned: RATIO
    }),
    type: "'choice'"
});

const jevResponseSchema = type({
    answers: type({
        authorization: authorizationAnswerSchema,
        material_uncertainty: noulAnswerSchema,
        risk: riskAnswerSchema
    }),
    model: "string"
});

const requestJevReview = async (state: ReviewState, options: JevClientOptions): Promise<JevReviewResult> => {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? JEV_TIMEOUT_MS;
    const timer = setTimeout(() => {
        controller.abort();
    }, timeoutMs);

    const fetchImpl = options.fetchImpl ?? fetch;

    try {
        const response = await fetchImpl(JEV_ENDPOINT, {
            body: JSON.stringify({
                model: JEV_MODEL,
                questions: REVIEW_QUESTIONS,
                state
            }),
            headers: {
                Authorization: `Bearer ${options.apiKey}`,
                "Content-Type": "application/json"
            },
            method: "POST",
            signal: controller.signal
        });

        if (!response.ok) {
            return {
                ok: false
            };
        }

        const parsed: unknown = await response.json();
        const validated = jevResponseSchema(parsed);

        if (validated instanceof type.errors) {
            return {
                ok: false
            };
        }

        if (validated.model !== JEV_MODEL) {
            return {
                ok: false
            };
        }

        return {
            answers: validated.answers,
            ok: true
        };
    } catch {
        return {
            ok: false
        };
    } finally {
        clearTimeout(timer);
    }
};

export { requestJevReview, type JevFetch, type JevReviewResult };
