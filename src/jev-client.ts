/* eslint-disable eslint-core-js/camelcase */
import { JEV_ENDPOINT, JEV_MODEL, JEV_TIMEOUT_MS, REVIEW_QUESTIONS, type ReviewState } from "./jev-policy";
import type { ReviewFailure } from "./review-log";
import { type } from "arktype";

type JevFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface JevClientOptions {
    apiKey: string;
    fetchImpl?: JevFetch;
    timeoutMs?: number;
}

const RATIO = "number >= 0 & number <= 1";
const MAX_FAILURE_BODY_LENGTH = 4_096;
const BODY_START = 0;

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

type Answers = (typeof jevResponseSchema.infer)["answers"];

type JevReviewResult =
    | {
          ok: true;
          answers: Answers;
          response: unknown;
      }
    | {
          ok: false;
          failure: ReviewFailure;
      };

const truncateFailureBody = (body: string): string => body.slice(BODY_START, MAX_FAILURE_BODY_LENGTH);

const failure = (details: ReviewFailure): JevReviewResult => ({
    failure: details,
    ok: false
});

type ParsedJson = { ok: true; value: unknown } | { ok: false };

const parseJson = (body: string): ParsedJson => {
    try {
        return {
            ok: true,
            value: JSON.parse(body)
        };
    } catch {
        return {
            ok: false
        };
    }
};

const interpretResponse = (response: Response, body: string): JevReviewResult => {
    if (!response.ok) {
        return failure({
            body: truncateFailureBody(body),
            reason: "http_error",
            status: response.status
        });
    }

    const parsed = parseJson(body);

    if (!parsed.ok) {
        return failure({
            body: truncateFailureBody(body),
            reason: "invalid_json"
        });
    }

    const validated = jevResponseSchema(parsed.value);

    if (validated instanceof type.errors) {
        return failure({
            body: truncateFailureBody(body),
            reason: "schema_mismatch"
        });
    }

    if (validated.model !== JEV_MODEL) {
        return failure({
            body: truncateFailureBody(body),
            reason: "model_mismatch"
        });
    }

    return {
        answers: validated.answers,
        ok: true,
        response: parsed.value
    };
};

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

        const body = await response.text();

        return interpretResponse(response, body);
    } catch {
        return failure({
            reason: controller.signal.aborted ? "timeout" : "network_error"
        });
    } finally {
        clearTimeout(timer);
    }
};

export { requestJevReview, type Answers, type JevFetch, type JevReviewResult };
