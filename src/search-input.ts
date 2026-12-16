import path from "node:path";
import { resolveRequestedPath } from "./path-policy.js";
import { type } from "arktype";

const DEFAULT_SEARCH_LIMIT = 100;
const EMPTY = "";
const DEFAULT_PATH = ".";
const DROPPED_GLOB_PATHS = new Set(["undefined", "null"]);

const grepInputSchema = type({
    "caseSensitive?": "boolean",
    "include?": "string",
    "limit?": "number.integer >= 1",
    "literal?": "boolean",
    "path?": "string",
    pattern: "string"
});

const globInputSchema = type({
    "hidden?": "boolean",
    "limit?": "number.integer >= 1",
    "path?": "string",
    pattern: "string"
});

interface GrepInput {
    caseSensitive: boolean;
    include: string | null;
    limit: number;
    literal: boolean;
    path: string | null;
    pattern: string;
}

interface GlobInput {
    hidden: boolean;
    limit: number;
    path: string | null;
    pattern: string;
}

const assertNoNul = (value: string | null, label: string): void => {
    const hasNul = value?.includes("\0") ?? false;

    if (hasNul) {
        throw new Error(`Invalid ${label}: NUL bytes are not allowed.`);
    }
};

const parseGrepInput = (rawInput: unknown): GrepInput => {
    const parsed = grepInputSchema.assert(rawInput);
    const { pattern } = parsed;
    const include = typeof parsed.include === "undefined" ? null : parsed.include;
    const inputPath = typeof parsed.path === "undefined" ? null : parsed.path;

    assertNoNul(pattern, "pattern");
    assertNoNul(include, "include");
    assertNoNul(inputPath, "path");

    if (pattern === EMPTY) throw new Error("Pattern must not be empty");

    return {
        caseSensitive: parsed.caseSensitive ?? true,
        include,
        limit: parsed.limit ?? DEFAULT_SEARCH_LIMIT,
        literal: parsed.literal ?? false,
        path: inputPath,
        pattern
    };
};

const parseGlobInput = (rawInput: unknown): GlobInput => {
    const parsed = globInputSchema.assert(rawInput);
    const { pattern } = parsed;
    const rawPath = parsed.path;
    const dropped = typeof rawPath === "string" && DROPPED_GLOB_PATHS.has(rawPath);
    const inputPath = typeof rawPath === "undefined" || dropped ? null : rawPath;

    assertNoNul(pattern, "pattern");
    assertNoNul(inputPath, "path");

    return {
        hidden: parsed.hidden ?? false,
        limit: parsed.limit ?? DEFAULT_SEARCH_LIMIT,
        path: inputPath,
        pattern
    };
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
