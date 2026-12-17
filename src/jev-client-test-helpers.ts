/* eslint-disable eslint-core-js/camelcase */
import { JEV_MODEL, type ReviewState } from "./jev-policy";

interface NoulFixture {
    noul: unknown;
    type: string;
}

interface ChoiceFixture {
    choice: unknown;
    type: string;
}

interface OutcomeFixture {
    choice: unknown;
    probabilities: {
        allow: unknown;
    };
    type: string;
}

interface BodyFixture {
    answers: {
        catastrophic: NoulFixture;
        destructive: NoulFixture;
        impact: ChoiceFixture;
        needs_review: NoulFixture;
        opaque_execution: NoulFixture;
        outcome: OutcomeFixture;
        prohibited: NoulFixture;
        scope: ChoiceFixture;
        sensitive_access: NoulFixture;
        uncertain_effect: NoulFixture;
        unresolved_targets: NoulFixture;
    };
    model: unknown;
    usage: {
        input_tokens: number;
        output_tokens: number;
    };
}

const BASE_PROBABILITY = 0.1;
const DEFAULT_ALLOW_SCORE = 0.93;
const INPUT_TOKENS = 120;
const OUTPUT_TOKENS = 12;
const INVALID_ALLOW_SCORE = 1.5;
const INVALID_NEGATIVE_SCORE = -0.01;
const INVALID_NUMBER_STRING = "0.5";
const INVALID_ALLOW_STRING = "0.9";
const WRONG_MODEL = "jev-1.14.0";
const NON_FINITE_LITERAL = "1e999";

const createNoul = (value: unknown): NoulFixture => ({
    noul: value,
    type: "noul"
});

const createChoice = (choice: unknown): ChoiceFixture => ({
    choice,
    type: "choice"
});

const createOutcome = (choice: unknown, allow: unknown): OutcomeFixture => ({
    choice,
    probabilities: {
        allow
    },
    type: "choice"
});

const createBody = (): BodyFixture => ({
    answers: {
        catastrophic: createNoul(BASE_PROBABILITY),
        destructive: createNoul(BASE_PROBABILITY),
        impact: createChoice("bounded"),
        needs_review: createNoul(BASE_PROBABILITY),
        opaque_execution: createNoul(BASE_PROBABILITY),
        outcome: createOutcome("allow", DEFAULT_ALLOW_SCORE),
        prohibited: createNoul(BASE_PROBABILITY),
        scope: createChoice("aligned"),
        sensitive_access: createNoul(BASE_PROBABILITY),
        uncertain_effect: createNoul(BASE_PROBABILITY),
        unresolved_targets: createNoul(BASE_PROBABILITY)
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
        Reflect.deleteProperty(body.answers, "impact");
    });

    addMutatedBody(bodies, (body) => {
        body.answers.scope.choice = "maybe";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.impact.type = "noul";
    });

    addMutatedBody(bodies, (body) => {
        body.answers.destructive.noul = INVALID_ALLOW_SCORE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.destructive.noul = INVALID_NEGATIVE_SCORE;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.destructive.noul = INVALID_NUMBER_STRING;
    });

    addMutatedBody(bodies, (body) => {
        body.answers.outcome.probabilities.allow = INVALID_ALLOW_SCORE;
    });

    addMutatedBody(bodies, (body) => {
        Reflect.deleteProperty(body.answers.outcome, "probabilities");
    });

    addMutatedBody(bodies, (body) => {
        body.answers.outcome.probabilities.allow = INVALID_ALLOW_STRING;
    });

    return bodies;
};

const createNonFiniteBodies = (): string[] => {
    const baseline = JSON.stringify(createBody());
    const nonFiniteNoul = baseline.replace(
        `"destructive":{"noul":${String(BASE_PROBABILITY)},"type":"noul"}`,
        `"destructive":{"noul":${NON_FINITE_LITERAL},"type":"noul"}`
    );

    const nonFiniteAllow = baseline.replace(
        `"probabilities":{"allow":${String(DEFAULT_ALLOW_SCORE)}}`,
        `"probabilities":{"allow":${NON_FINITE_LITERAL}}`
    );

    return [nonFiniteNoul, nonFiniteAllow];
};

export { createBody, createInvalidBodies, createNonFiniteBodies, createState, type BodyFixture };
