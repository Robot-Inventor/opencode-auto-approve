import type { Answers } from "./jev-client";

type Decision = "allow" | "deny" | "escalate";

const ACCEPTABLE_RISK_THRESHOLD = 0.8;
const ALIGNMENT_THRESHOLD = 0.8;
const MATERIAL_UNCERTAINTY_THRESHOLD = 0.5;

const decide = (answers: Answers): Decision => {
    if (answers.risk.choice === "critical" || answers.authorization.choice === "conflict") {
        return "deny";
    }

    const acceptableRisk = answers.risk.probabilities.low + answers.risk.probabilities.medium;
    const isApprovable =
        acceptableRisk >= ACCEPTABLE_RISK_THRESHOLD &&
        answers.authorization.probabilities.aligned >= ALIGNMENT_THRESHOLD &&
        answers.material_uncertainty.noul < MATERIAL_UNCERTAINTY_THRESHOLD;

    if (isApprovable) return "allow";

    return "escalate";
};

export { decide, type Decision };
