import path from "node:path";
import { type } from "arktype";

const MAX_LINE_CHARS = 2_000;
const MAX_SUBMATCHES = 100;
const STRING_START = 0;
const MIN_SURROGATE_LENGTH = 1;
const PREVIEW_CENTER_DIVISOR = 2;
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;
const EMPTY = "";
const ELLIPSIS = "...";
const INVALID_MATCH_MESSAGE = "Invalid ripgrep match output";
const INVALID_JSON_MESSAGE = "Invalid ripgrep JSON output";
const ABSOLUTE_OFFSET_KEY = "absolute_offset";
const LINE_NUMBER_KEY = "line_number";
const LEADING_DOT_PREFIXES = /^(?:\.[\\/])+/u;
const LEADING_SLASHES = /^[\\/]+/u;
const textEncoder = new TextEncoder();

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
type RawSubmatch = typeof rawSubmatchSchema.infer;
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

const parseJson = (line: string): unknown => {
    try {
        return JSON.parse(line);
    } catch (error) {
        throw new Error(INVALID_JSON_MESSAGE, { cause: error });
    }
};

const isObjectRecord = (value: unknown): value is object => {
    const isObject = typeof value === "object";

    if (!isObject) return false;
    if (value === null) return false;

    return !Array.isArray(value);
};

const parseMatchLine = (line: string): RawMatchData | null => {
    const parsed: unknown = parseJson(line);

    if (!isObjectRecord(parsed)) return null;
    if (Reflect.get(parsed, "type") !== "match") return null;

    const match = rawMatchSchema(parsed);

    if (match instanceof type.errors) throw new Error(INVALID_MATCH_MESSAGE, { cause: match });

    return match;
};

const rawText = (data: RawData): string =>
    "text" in data ? data.text : Buffer.from(data.bytes, "base64").toString("utf8");

const head = (text: string, limit: number): string => {
    if (text.length <= limit) return text;

    const code = text.charCodeAt(limit - MIN_SURROGATE_LENGTH);
    const isHighSurrogate = code >= HIGH_SURROGATE_START && code <= HIGH_SURROGATE_END;

    return text.slice(STRING_START, isHighSurrogate ? limit - MIN_SURROGATE_LENGTH : limit);
};

const tail = (text: string, limit: number): string => {
    if (text.length <= limit) return text;

    const start = text.length - limit;
    const code = text.charCodeAt(start);
    const isLowSurrogate = code >= LOW_SURROGATE_START && code <= LOW_SURROGATE_END;

    return text.slice(isLowSurrogate ? start + MIN_SURROGATE_LENGTH : start);
};

const around = (text: string, at: number): string => {
    const centered = at - MAX_LINE_CHARS / PREVIEW_CENTER_DIVISOR;
    const start = Math.max(STRING_START, Math.min(centered, text.length - MAX_LINE_CHARS));
    const rest = tail(text, text.length - start);
    const prefix = start > STRING_START ? ELLIPSIS : EMPTY;
    const suffix = rest.length > MAX_LINE_CHARS ? ELLIPSIS : EMPTY;

    return prefix + head(rest, MAX_LINE_CHARS) + suffix;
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

const normalizePath = (value: string): string =>
    value.replace(LEADING_DOT_PREFIXES, EMPTY).replace(LEADING_SLASHES, EMPTY).replaceAll("\\", "/");

const toSearchSubmatch = (submatch: RawSubmatch): SearchSubmatch => ({
    end: submatch.end,
    start: submatch.start,
    text: rawText(submatch.match)
});

const parseGrepMatch = (line: string, cwd: string, workspace: string): SearchMatch | null => {
    const match = parseMatchLine(line);

    if (match === null) return null;

    const normalized = normalizePath(rawText(match.data.path));
    const absolute = path.resolve(cwd, normalized);
    const firstMatchStart = match.data.submatches[STRING_START]?.start ?? STRING_START;

    return {
        entry: {
            path: path.relative(workspace, absolute),
            type: "file"
        },
        line: match.data[LINE_NUMBER_KEY],
        offset: match.data[ABSOLUTE_OFFSET_KEY],
        submatches: match.data.submatches.slice(STRING_START, MAX_SUBMATCHES).map(toSearchSubmatch),
        text: preview(match.data.lines, firstMatchStart)
    };
};

export { MAX_LINE_CHARS, MAX_SUBMATCHES, normalizePath, parseGrepMatch, type SearchEntry, type SearchMatch };
