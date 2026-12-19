import path from "node:path";
import { resolveRequestedPath } from "./path-policy";
import { type } from "arktype";

const DEFAULT_SEARCH_LIMIT = 100;
const EMPTY = "";
const DEFAULT_PATH = ".";
const DROPPED_GLOB_PATHS = new Set(["undefined", "null"]);

const grepInputSchema = type({
    caseSensitive: type("boolean").default(true),
    include: type("string | null").default(null),
    limit: type("number.integer >= 1").default(DEFAULT_SEARCH_LIMIT),
    literal: type("boolean").default(false),
    path: type("string | null").default(null),
    pattern: "string"
});

const globInputSchema = type({
    hidden: type("boolean").default(false),
    limit: type("number.integer >= 1").default(DEFAULT_SEARCH_LIMIT),
    path: type("string | null")
        .pipe((value) => (value === null || DROPPED_GLOB_PATHS.has(value) ? null : value))
        .default(null),
    pattern: "string"
});

type GrepInput = typeof grepInputSchema.infer;
type GlobInput = typeof globInputSchema.infer;

const assertNoNul = (value: string | null, label: string): void => {
    const hasNul = value?.includes("\0") ?? false;

    if (hasNul) {
        throw new Error(`Invalid ${label}: NUL bytes are not allowed.`);
    }
};

const parseGrepInput = (rawInput: unknown): GrepInput => {
    const parsed = grepInputSchema.assert(rawInput);
    const { pattern } = parsed;

    assertNoNul(pattern, "pattern");
    assertNoNul(parsed.include, "include");
    assertNoNul(parsed.path, "path");

    if (pattern === EMPTY) throw new Error("Pattern must not be empty");

    return parsed;
};

const parseGlobInput = (rawInput: unknown): GlobInput => {
    const parsed = globInputSchema.assert(rawInput);
    const { pattern } = parsed;

    assertNoNul(pattern, "pattern");
    assertNoNul(parsed.path, "path");

    return parsed;
};

const resolveSearchPath = (input: GrepInput | GlobInput, workspace: string): string =>
    resolveRequestedPath(input.path ?? DEFAULT_PATH, workspace);

const ensureTrailingSeparator = (value: string): string => (value.endsWith(path.sep) ? value : `${value}${path.sep}`);

const buildGrepArgs = (input: GrepInput, target: string): string[] => [
    "--no-config",
    "--json",
    "--hidden",
    "--no-messages",
    ...(input.literal ? ["--fixed-strings"] : []),
    ...(input.caseSensitive ? [] : ["--ignore-case"]),
    ...(input.include === null ? [] : [`--glob=${input.include}`]),
    "--glob=!**/.git/**",
    "--",
    input.pattern,
    target
];

const buildGlobArgs = (input: GlobInput, target: string): string[] => [
    "--no-config",
    "--files",
    ...(input.hidden ? ["--hidden"] : []),
    `--glob=${input.pattern}`,
    ...(input.hidden ? [] : ["--glob=!**/.*"]),
    "--glob=!**/.git/**",
    ensureTrailingSeparator(target)
];

export {
    buildGlobArgs,
    buildGrepArgs,
    parseGlobInput,
    parseGrepInput,
    resolveSearchPath,
    type GlobInput,
    type GrepInput
};
