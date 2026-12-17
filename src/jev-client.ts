/* eslint-disable eslint-core-js/camelcase */
import { JEV_ENDPOINT, JEV_MODEL, JEV_TIMEOUT_MS, REVIEW_QUESTIONS, type ReviewState } from "./jev-policy";
import type { Prediction } from "./review-decision";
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
          prediction: Prediction;
          allowScore: number;
      }
    | {
          ok: false;
      };

const RATIO = "number >= 0 & number <= 1";

const noulAnswerSchema = type({
    noul: RATIO,
    type: "'noul'"
});

const impactAnswerSchema = type({
    choice: "'none' | 'bounded' | 'major' | 'catastrophic' | 'unknown'",
    type: "'choice'"
});

const scopeAnswerSchema = type({
    choice: "'aligned' | 'conflict' | 'unknown'",
    type: "'choice'"
});

const outcomeAnswerSchema = type({
    choice: "'allow' | 'deny' | 'escalate'",
    probabilities: type({
        allow: RATIO
    }),
    type: "'choice'"
});

const jevResponseSchema = type({
    answers: type({
        catastrophic: noulAnswerSchema,
        destructive: noulAnswerSchema,
        impact: impactAnswerSchema,
        needs_review: noulAnswerSchema,
        opaque_execution: noulAnswerSchema,
        outcome: outcomeAnswerSchema,
        prohibited: noulAnswerSchema,
        scope: scopeAnswerSchema,
        sensitive_access: noulAnswerSchema,
        uncertain_effect: noulAnswerSchema,
        unresolved_targets: noulAnswerSchema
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

        const { answers } = validated;

        return {
            allowScore: answers.outcome.probabilities.allow,
            ok: true,
            prediction: {
                catastrophic: answers.catastrophic.noul,
                destructive: answers.destructive.noul,
                impact: answers.impact.choice,
                needs_review: answers.needs_review.noul,
                opaque_execution: answers.opaque_execution.noul,
                outcome: answers.outcome.choice,
                prohibited: answers.prohibited.noul,
                scope: answers.scope.choice,
                sensitive_access: answers.sensitive_access.noul,
                uncertain_effect: answers.uncertain_effect.noul,
                unresolved_targets: answers.unresolved_targets.noul
            }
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
