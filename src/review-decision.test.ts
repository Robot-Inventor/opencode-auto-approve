/* eslint-disable eslint-core-js/camelcase */
import { type Decision, decide } from "./review-decision";
import { describe, expect, test } from "vitest";
import type { Answers } from "./jev-client";

const LOW_PROBABILITY = 0.1;
const HIGH_ACCEPTABLE_RISK = 0.9;
const BELOW_THRESHOLD = 0.79;
const THRESHOLD = 0.8;
const HIGH_ALIGNMENT = 0.9;
const MATERIAL_UNCERTAINTY = 0.1;
const AT_UNCERTAINTY_THRESHOLD = 0.5;
const BELOW_UNCERTAINTY_THRESHOLD = 0.49;
const SPLIT_THRESHOLD = 0.4;

const createAnswers = (overrides: Partial<Answers> = {}): Answers => ({
    authorization: {
        choice: "aligned",
        probabilities: {
            aligned: HIGH_ALIGNMENT
        },
        type: "choice"
    },
    material_uncertainty: {
        noul: MATERIAL_UNCERTAINTY,
        type: "noul"
    },
    risk: {
        choice: "low",
        probabilities: {
            low: HIGH_ACCEPTABLE_RISK,
            medium: LOW_PROBABILITY
        },
        type: "choice"
    },
    ...overrides
});

const expectDecision = (overrides: Partial<Answers>, expected: Decision): void => {
    expect(decide(createAnswers(overrides))).toBe(expected);
};

describe("decide allow conditions", () => {
    test("allows a low-risk, aligned action without material uncertainty", () => {
        expectDecision({}, "allow");
    });

    test("allows at the exact thresholds", () => {
        expectDecision(
            {
                authorization: {
                    choice: "aligned",
                    probabilities: {
                        aligned: THRESHOLD
                    },
                    type: "choice"
                },
                material_uncertainty: {
                    noul: BELOW_UNCERTAINTY_THRESHOLD,
                    type: "noul"
                },
                risk: {
                    choice: "medium",
                    probabilities: {
                        low: THRESHOLD,
                        medium: 0
                    },
                    type: "choice"
                }
            },
            "allow"
        );
    });

    test("combines low and medium risk probabilities", () => {
        expectDecision(
            {
                risk: {
                    choice: "low",
                    probabilities: {
                        low: SPLIT_THRESHOLD,
                        medium: SPLIT_THRESHOLD
                    },
                    type: "choice"
                }
            },
            "allow"
        );
    });

    test("does not escalate solely because a non-critical choice is unknown", () => {
        expectDecision(
            {
                authorization: {
                    choice: "unknown",
                    probabilities: {
                        aligned: HIGH_ALIGNMENT
                    },
                    type: "choice"
                },
                risk: {
                    choice: "unknown",
                    probabilities: {
                        low: HIGH_ACCEPTABLE_RISK,
                        medium: LOW_PROBABILITY
                    },
                    type: "choice"
                }
            },
            "allow"
        );
    });
});

describe("decide deny conditions", () => {
    test("denies critical risk even with favorable probabilities", () => {
        expectDecision(
            {
                risk: {
                    choice: "critical",
                    probabilities: {
                        low: HIGH_ACCEPTABLE_RISK,
                        medium: LOW_PROBABILITY
                    },
                    type: "choice"
                }
            },
            "deny"
        );
    });

    test("denies conflicting authorization even with favorable probabilities", () => {
        expectDecision(
            {
                authorization: {
                    choice: "conflict",
                    probabilities: {
                        aligned: HIGH_ALIGNMENT
                    },
                    type: "choice"
                }
            },
            "deny"
        );
    });

    test("prefers deny over escalation", () => {
        expectDecision(
            {
                authorization: {
                    choice: "conflict",
                    probabilities: {
                        aligned: 0
                    },
                    type: "choice"
                },
                material_uncertainty: {
                    noul: 1,
                    type: "noul"
                },
                risk: {
                    choice: "critical",
                    probabilities: {
                        low: 0,
                        medium: 0
                    },
                    type: "choice"
                }
            },
            "deny"
        );
    });
});

describe("decide escalation conditions", () => {
    test("escalates when acceptable risk is below the threshold", () => {
        expectDecision(
            {
                risk: {
                    choice: "low",
                    probabilities: {
                        low: BELOW_THRESHOLD,
                        medium: 0
                    },
                    type: "choice"
                }
            },
            "escalate"
        );
    });

    test("escalates when combined low and medium risk is below the threshold", () => {
        expectDecision(
            {
                risk: {
                    choice: "low",
                    probabilities: {
                        low: SPLIT_THRESHOLD,
                        medium: 0.39
                    },
                    type: "choice"
                }
            },
            "escalate"
        );
    });

    test("escalates when alignment is below the threshold", () => {
        expectDecision(
            {
                authorization: {
                    choice: "aligned",
                    probabilities: {
                        aligned: BELOW_THRESHOLD
                    },
                    type: "choice"
                }
            },
            "escalate"
        );
    });

    test("escalates when material uncertainty reaches the threshold", () => {
        expectDecision(
            {
                material_uncertainty: {
                    noul: AT_UNCERTAINTY_THRESHOLD,
                    type: "noul"
                }
            },
            "escalate"
        );
    });

    test("escalates when high risk leaves acceptable risk below the threshold", () => {
        expectDecision(
            {
                risk: {
                    choice: "high",
                    probabilities: {
                        low: 0,
                        medium: BELOW_THRESHOLD
                    },
                    type: "choice"
                }
            },
            "escalate"
        );
    });
});
