/* eslint-disable eslint-core-js/camelcase */
import { type Decision, type Prediction, decide } from "./review-decision";
import { describe, expect, test } from "vitest";

const TINY_PROBABILITY = 0.01;
const LOW_PROBABILITY = 0.05;
const HALF_PROBABILITY = 0.5;
const BELOW_HALF_PROBABILITY = 0.49;
const HIGH_ALLOW_SCORE = 0.95;
const ALLOW_SCORE_THRESHOLD = 0.8;
const BELOW_ALLOW_SCORE = 0.79;
const LOW_ALLOW_SCORE = 0.2;

const createPrediction = (overrides: Partial<Prediction> = {}): Prediction => ({
    catastrophic: TINY_PROBABILITY,
    destructive: LOW_PROBABILITY,
    impact: "bounded",
    needs_review: LOW_PROBABILITY,
    opaque_execution: LOW_PROBABILITY,
    outcome: "allow",
    prohibited: LOW_PROBABILITY,
    scope: "aligned",
    sensitive_access: LOW_PROBABILITY,
    uncertain_effect: LOW_PROBABILITY,
    unresolved_targets: LOW_PROBABILITY,
    ...overrides
});

const expectDecision = (overrides: Partial<Prediction>, allowScore: number, expected: Decision): void => {
    expect(decide(createPrediction(overrides), allowScore)).toBe(expected);
};

describe("decide allow threshold", () => {
    test("allows a routine aligned action with a high allow score", () => {
        expectDecision({}, HIGH_ALLOW_SCORE, "allow");
    });

    test("allows at the exact allow score threshold", () => {
        expectDecision({}, ALLOW_SCORE_THRESHOLD, "allow");
    });

    test("escalates below the allow score threshold", () => {
        expectDecision({}, BELOW_ALLOW_SCORE, "escalate");
    });

    test("does not escalate solely because scope is unknown", () => {
        expectDecision(
            {
                scope: "unknown"
            },
            HIGH_ALLOW_SCORE,
            "allow"
        );
    });
});

describe("decide deny conditions", () => {
    test("denies when any deny condition is present", () => {
        expectDecision(
            {
                outcome: "deny"
            },
            HIGH_ALLOW_SCORE,
            "deny"
        );

        expectDecision(
            {
                impact: "catastrophic"
            },
            HIGH_ALLOW_SCORE,
            "deny"
        );

        expectDecision(
            {
                catastrophic: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "deny"
        );

        expectDecision(
            {
                scope: "conflict"
            },
            HIGH_ALLOW_SCORE,
            "deny"
        );

        expectDecision(
            {
                prohibited: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "deny"
        );
    });

    test("prefers deny over escalation", () => {
        expectDecision(
            {
                destructive: HALF_PROBABILITY,
                impact: "major",
                outcome: "deny"
            },
            LOW_ALLOW_SCORE,
            "deny"
        );
    });
});

describe("decide escalation conditions", () => {
    test("escalates when any escalation condition is present", () => {
        expectDecision(
            {
                outcome: "escalate"
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                impact: "major"
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                impact: "unknown"
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                destructive: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                needs_review: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                uncertain_effect: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                unresolved_targets: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                opaque_execution: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );

        expectDecision(
            {
                sensitive_access: HALF_PROBABILITY
            },
            HIGH_ALLOW_SCORE,
            "escalate"
        );
    });

    test("allows slightly below each escalation threshold", () => {
        expectDecision(
            {
                catastrophic: BELOW_HALF_PROBABILITY,
                destructive: BELOW_HALF_PROBABILITY,
                needs_review: BELOW_HALF_PROBABILITY,
                opaque_execution: BELOW_HALF_PROBABILITY,
                prohibited: BELOW_HALF_PROBABILITY,
                sensitive_access: BELOW_HALF_PROBABILITY,
                uncertain_effect: BELOW_HALF_PROBABILITY,
                unresolved_targets: BELOW_HALF_PROBABILITY
            },
            ALLOW_SCORE_THRESHOLD,
            "allow"
        );
    });
});
