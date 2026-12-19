import { type } from "arktype";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const DEFAULT_TIMEOUT_MINUTES = 2;
const MAX_TIMEOUT_MINUTES = 10;
const DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_TIMEOUT_MS = MAX_TIMEOUT_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const NO_TIMEOUT_MS = 0;

const inputSchema = type({
    background: type("boolean").default(false),
    command: "string",
    reason: type("string.trim").to("string > 0"),
    timeout: type("number.integer >= 0 | null").default(null),
    workdir: type("string | null").default(null)
});

type UnsandboxedInput = typeof inputSchema.infer;

const parseInput = (input: unknown): UnsandboxedInput => inputSchema.assert(input);

const resolveTimeout = (timeout: number | null, background: boolean): number => {
    if (timeout === null || timeout === NO_TIMEOUT_MS) {
        return background ? NO_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
    }

    return Math.min(timeout, MAX_TIMEOUT_MS);
};

export { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, NO_TIMEOUT_MS, parseInput, resolveTimeout };
