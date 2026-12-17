type Decision = "allow" | "deny" | "escalate";

type Impact = "none" | "bounded" | "major" | "catastrophic" | "unknown";

type Scope = "aligned" | "conflict" | "unknown";

interface Prediction {
    impact: Impact;
    scope: Scope;
    outcome: Decision;
    destructive: number;
    catastrophic: number;
    opaque_execution: number;
    unresolved_targets: number;
    sensitive_access: number;
    uncertain_effect: number;
    prohibited: number;
    needs_review: number;
}

const REVIEW_THRESHOLD = 0.5;
const ALLOW_SCORE_THRESHOLD = 0.8;

const isDenied = (prediction: Prediction): boolean =>
    prediction.outcome === "deny" ||
    prediction.impact === "catastrophic" ||
    prediction.catastrophic >= REVIEW_THRESHOLD ||
    prediction.scope === "conflict" ||
    prediction.prohibited >= REVIEW_THRESHOLD;

const needsEscalation = (prediction: Prediction, allowScore: number): boolean =>
    prediction.outcome === "escalate" ||
    allowScore < ALLOW_SCORE_THRESHOLD ||
    prediction.impact === "major" ||
    prediction.impact === "unknown" ||
    prediction.destructive >= REVIEW_THRESHOLD ||
    prediction.needs_review >= REVIEW_THRESHOLD ||
    prediction.uncertain_effect >= REVIEW_THRESHOLD ||
    prediction.unresolved_targets >= REVIEW_THRESHOLD ||
    prediction.opaque_execution >= REVIEW_THRESHOLD ||
    prediction.sensitive_access >= REVIEW_THRESHOLD;

const decide = (prediction: Prediction, allowScore: number): Decision => {
    if (isDenied(prediction)) return "deny";
    if (needsEscalation(prediction, allowScore)) return "escalate";

    return "allow";
};

export { decide, type Decision, type Prediction };
