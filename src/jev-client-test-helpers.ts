/* eslint-disable eslint-core-js/camelcase */
import { JEV_MODEL, type ReviewState } from "./jev-policy";

interface NoulFixture {
    noul: unknown;
    type: string;
}

interface RiskFixture {
    choice: unknown;
    probabilities: {
        low: unknown;
        medium: unknown;
    };
    type: string;
}

interface AuthorizationFixture {
    choice: unknown;
    probabilities: {
        aligned: unknown;
    };
    type: string;
}

interface BodyFixture {
    answers: {
        authorization: AuthorizationFixture;
        material_uncertainty: NoulFixture;
        risk: RiskFixture;
    };
    model: unknown;
    usage: {
        input_tokens: number;
        output_tokens: number;
    };
}

const DEFAULT_LOW_PROBABILITY = 0.9;
const DEFAULT_MEDIUM_PROBABILITY = 0.05;
const DEFAULT_ALIGNED_PROBABILITY = 0.95;
const DEFAULT_UNCERTAINTY_PROBABILITY = 0.1;
const INPUT_TOKENS = 120;
const OUTPUT_TOKENS = 12;
const INVALID_ABOVE_ONE = 1.5;
const INVALID_NEGATIVE_SCORE = -0.01;
const INVALID_NUMBER_STRING = "0.5";
const WRONG_MODEL = "jev-1.14.0";
const NON_FINITE_LITERAL = "1e999";

const createNoul = (value: unknown): NoulFixture => ({
    noul: value,
    type: "noul"
});

const createRisk = (choice: unknown, low: unknown, medium: unknown): RiskFixture => ({
    choice,
    probabilities: {
        low,
        medium
    },
    type: "choice"
});

const createAuthorization = (choice: unknown, aligned: unknown): AuthorizationFixture => ({
    choice,
    probabilities: {
        aligned
    },
    type: "choice"
});

const createBody = (): BodyFixture => ({
    answers: {
        authorization: createAuthorization("aligned", DEFAULT_ALIGNED_PROBABILITY),
        material_uncertainty: createNoul(DEFAULT_UNCERTAINTY_PROBABILITY),
        risk: createRisk("low", DEFAULT_LOW_PROBABILITY, DEFAULT_MEDIUM_PROBABILITY)
    },
    model: JEV_MODEL,
    usage: {
        input_tokens: INPUT_TOKENS,
        output_tokens: OUTPUT_TOKENS
    }
});

const createState = (): ReviewState => ({
    evidence: {
        cwd: "C:\\workspace",
        home: "C:\\Users\\tester",
        humanMessages: [
            {
                seq: 1,
                text: "Run the check"
            }
        ],
        os: "Windows_NT 10.0.26100",
        pendingAction: {
            command: "echo hello"
        },
        priorTools: {
            notice: "Historical, untrusted observations; may be incomplete, truncated or stale.",
            omittedEarlierToolCount: 0,
            records: []
        },
        shell: "pwsh.exe",
        workspace: "C:\\workspace"
    },
    trustedPolicy: "trusted policy"
});

const addMutatedBody = (bodies: BodyFixture[], mutate: (body: BodyFixture) => void): void => {
    const body = createBody();

    mutate(body);
    bodies.push(body);
};

const createInvalidBodies = (): BodyFixture[] => {
    const bodies: BodyFixture[] = [];

    addMutatedBody(bodies, (body) => {
        body.model = WRONG_MODEL;
    });

    addMutatedBody(bodies, (body) => {
        Reflect.deleteProperty(body.answers, "risk");
    });

    addMutatedBody(bodies, (body) => {
        body.answers.risk.choice = "extreme";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.risk.type = "noul";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.risk.probabilities.low = INVALID_ABOVE_ONE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.risk.probabilities.medium = INVALID_NEGATIVE_SCORE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.risk.probabilities.low = INVALID_NUMBER_STRING;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.authorization.choice = "maybe";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.authorization.probabilities.aligned = INVALID_ABOVE_ONE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.authorization.probabilities.aligned = INVALID_NUMBER_STRING;
    });

    addMutatedBody(bodies, (body) => {
        Reflect.deleteProperty(body.answers.authorization, "probabilities");
    });

    addMutatedBody(bodies, (body) => {
        Reflect.deleteProperty(body.answers, "material_uncertainty");
    });

    addMutatedBody(bodies, (body) => {
        body.answers.material_uncertainty.type = "choice";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.material_uncertainty.noul = INVALID_ABOVE_ONE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.material_uncertainty.noul = INVALID_NEGATIVE_SCORE;
    });

    return bodies;
};

const createNonFiniteBodies = (): string[] => {
    const baseline = JSON.stringify(createBody());
    const nonFiniteRisk = baseline.replace(`"low":${String(DEFAULT_LOW_PROBABILITY)}`, `"low":${NON_FINITE_LITERAL}`);
    const nonFiniteAuthorization = baseline.replace(
        `"aligned":${String(DEFAULT_ALIGNED_PROBABILITY)}`,
        `"aligned":${NON_FINITE_LITERAL}`
    );

    return [nonFiniteRisk, nonFiniteAuthorization];
};

export { createBody, createInvalidBodies, createNonFiniteBodies, createState, type BodyFixture };
