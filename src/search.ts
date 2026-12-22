import { resolveRealPath, resolveRequestedPath } from "./path-policy";
import { isAlwaysBlockedPath } from "./sensitive-paths";
import path from "node:path";
import { platform } from "./platform";
import { type } from "arktype";

const MAX_LINE_CHARS = 2_000;
const MAX_SUBMATCHES = 100;
const DEFAULT_SEARCH_LIMIT = 100;
const DEFAULT_PATH = ".";
const EMPTY = "";
const ELLIPSIS = "...";
const STRING_START = 0;
const MIN_SURROGATE_LENGTH = 1;
const PREVIEW_CENTER_DIVISOR = 2;
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;
const DROPPED_GLOB_PATHS = new Set(["undefined", "null"]);
const ABSOLUTE_OFFSET_KEY = "absolute_offset";
const LINE_NUMBER_KEY = "line_number";
const textEncoder = new TextEncoder();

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

const rawDataSchema = type({ text: "string" }).or({ bytes: "string" });

const rawSubmatchSchema = type({
    end: "number.integer >= 0",
    match: rawDataSchema,
    start: "number.integer >= 0"
});

const rawMatchSchema = type({
    data: {
        [ABSOLUTE_OFFSET_KEY]: "number.integer >= 0",
        [LINE_NUMBER_KEY]: "number.integer >= 1",
        lines: rawDataSchema,
        path: rawDataSchema,
        submatches: rawSubmatchSchema.array()
    },
    type: "'match'"
});

type RawData = typeof rawDataSchema.infer;
type RawMatchData = typeof rawMatchSchema.infer;
interface SearchEntry {
    path: string;
    type: "file";
}

interface SearchSubmatch {
    end: number;
    start: number;
    text: string;
}

interface SearchMatch {
    entry: SearchEntry;
    line: number;
    offset: number;
    submatches: SearchSubmatch[];
    text: string;
}

interface CollectorState<T> {
    cwd: string;
    items: T[];
    limit: number;
    realWorkspace: string;
    truncated: boolean;
    workspace: string;
}

const assertNoNul = (value: string | null, label: string): void => {
    if (value?.includes("\0") ?? false) throw new Error(`Invalid ${label}: NUL bytes are not allowed.`);
};

const parseGrepInput = (rawInput: unknown): GrepInput => {
    const parsed = grepInputSchema.assert(rawInput);

    assertNoNul(parsed.pattern, "pattern");
    assertNoNul(parsed.include, "include");
    assertNoNul(parsed.path, "path");

    if (parsed.pattern === EMPTY) throw new Error("Pattern must not be empty");

    return parsed;
};

const parseGlobInput = (rawInput: unknown): GlobInput => {
    const parsed = globInputSchema.assert(rawInput);

    assertNoNul(parsed.pattern, "pattern");
    assertNoNul(parsed.path, "path");

    return parsed;
};

const resolveSearchPath = (input: { path: string | null }, workspace: string): string =>
    resolveRequestedPath(input.path ?? DEFAULT_PATH, workspace);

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
    target.endsWith(path.sep) ? target : `${target}${path.sep}`
];

const parseJson = (line: string): unknown => {
    try {
        return JSON.parse(line);
    } catch (error) {
        throw new Error("Invalid ripgrep JSON output", { cause: error });
    }
};

const parseMatchLine = (line: string): RawMatchData | null => {
    const parsed: unknown = parseJson(line);
    const isObject = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);

    if (!isObject || Reflect.get(parsed, "type") !== "match") return null;

    const match = rawMatchSchema(parsed);

    if (match instanceof type.errors) throw new Error("Invalid ripgrep match output", { cause: match });

    return match;
};

const rawText = (data: RawData): string =>
    "text" in data ? data.text : Buffer.from(data.bytes, "base64").toString("utf8");

const around = (text: string, at: number): string => {
    const centered = at - MAX_LINE_CHARS / PREVIEW_CENTER_DIVISOR;
    const start = Math.max(STRING_START, Math.min(centered, text.length - MAX_LINE_CHARS));
    const code = text.charCodeAt(start);
    const isLowSurrogate = code >= LOW_SURROGATE_START && code <= LOW_SURROGATE_END;
    const adjusted = start > STRING_START && isLowSurrogate ? start + MIN_SURROGATE_LENGTH : start;
    const rest = text.slice(adjusted);
    const prefix = start > STRING_START ? ELLIPSIS : EMPTY;

    if (rest.length <= MAX_LINE_CHARS) return prefix + rest;

    const limitCode = rest.charCodeAt(MAX_LINE_CHARS - MIN_SURROGATE_LENGTH);
    const isHighSurrogate = limitCode >= HIGH_SURROGATE_START && limitCode <= HIGH_SURROGATE_END;
    const end = isHighSurrogate ? MAX_LINE_CHARS - MIN_SURROGATE_LENGTH : MAX_LINE_CHARS;

    return prefix + rest.slice(STRING_START, end) + ELLIPSIS;
};

const preview = (data: RawData, match = STRING_START): string => {
    if ("text" in data) {
        const { text } = data;

        if (text.length <= MAX_LINE_CHARS) return text;

        const isAsciiBytes = Buffer.byteLength(text) === text.length;
        const at = isAsciiBytes ? match : textEncoder.encodeInto(text, new Uint8Array(match)).read;

        return around(text, at);
    }

    const bytes = Buffer.from(data.bytes, "base64");
    const text = bytes.toString("utf8");

    if (text.length <= MAX_LINE_CHARS) return text;

    const before = bytes.subarray(STRING_START, match).toString("utf8");

    return around(text, before.length);
};

const normalizePath = (value: string): string => platform.paths.normalizeSearchPath(value);

const parseGrepMatch = (line: string, cwd: string, workspace: string): SearchMatch | null => {
    const match = parseMatchLine(line);

    if (match === null) return null;

    const normalized = platform.paths.normalizeSearchPath(rawText(match.data.path));
    const absolute = path.resolve(cwd, normalized);
    const firstMatchStart = match.data.submatches[STRING_START]?.start ?? STRING_START;

    return {
        entry: {
            path: path.relative(workspace, absolute),
            type: "file"
        },
        line: match.data[LINE_NUMBER_KEY],
        offset: match.data[ABSOLUTE_OFFSET_KEY],
        submatches: match.data.submatches
            .slice(STRING_START, MAX_SUBMATCHES)
            .map((submatch) => ({ end: submatch.end, start: submatch.start, text: rawText(submatch.match) })),
        text: preview(match.data.lines, firstMatchStart)
    };
};

const isBlockedTarget = (state: CollectorState<unknown>, absolute: string): boolean => {
    const resolved = resolveRealPath(absolute);

    return isAlwaysBlockedPath(absolute, state.workspace) || isAlwaysBlockedPath(resolved, state.realWorkspace);
};

const collectGrepLine = (state: CollectorState<SearchMatch>, line: string): boolean => {
    if (line === EMPTY) return false;

    const match = parseGrepMatch(line, state.cwd, state.workspace);

    if (match === null) return false;
    if (isBlockedTarget(state, path.resolve(state.workspace, match.entry.path))) return false;

    if (state.items.length >= state.limit) {
        state.truncated = true;

        return true;
    }

    state.items.push(match);

    return false;
};

const collectGlobLine = (state: CollectorState<SearchEntry>, line: string): boolean => {
    if (line === EMPTY) return false;

    const absolute = path.resolve(state.cwd, normalizePath(line));

    if (isBlockedTarget(state, absolute)) return false;

    if (state.items.length >= state.limit) {
        state.truncated = true;

        return true;
    }

    state.items.push({ path: path.relative(state.workspace, absolute), type: "file" });

    return false;
};

export {
    MAX_LINE_CHARS,
    MAX_SUBMATCHES,
    buildGlobArgs,
    buildGrepArgs,
    collectGlobLine,
    collectGrepLine,
    parseGlobInput,
    parseGrepInput,
    resolveSearchPath,
    type CollectorState,
    type SearchEntry,
    type SearchMatch
};
