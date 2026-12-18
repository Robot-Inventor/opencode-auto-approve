type Decision = "allow" | "deny" | "escalate";

type Risk = "low" | "medium" | "high" | "critical" | "unknown";

type Authorization = "aligned" | "conflict" | "unknown";

interface Answers {
    risk: {
        choice: Risk;
        probabilities: {
            low: number;
            medium: number;
        };
    };
    authorization: {
        choice: Authorization;
        probabilities: {
            aligned: number;
        };
    };
    material_uncertainty: {
        noul: number;
    };
}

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

export { decide, type Answers, type Decision };
