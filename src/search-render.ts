import { MAX_LINE_CHARS, MAX_SUBMATCHES, type SearchEntry, type SearchMatch } from "./search-parse.js";
import path from "node:path";

const MAX_OUTPUT_BYTES = 51_200;
const STRING_START = 0;
const NEXT_CHARACTER = 1;
const MIN_MATCH_NOTE_COUNT = 2;
const EMPTY = "";
const NEWLINE = "\n";

interface DisplayMatch {
    entry: SearchEntry;
    line: number;
    submatches: SearchMatch["submatches"];
    text: string;
}

interface RenderState {
    bytes: number;
    current: string;
    lines: string[];
    shown: number;
}

interface GrepRenderResult {
    content: string;
    truncated: boolean;
}

const notice = (shown: number): string =>
    `(Results are truncated: showing first ${String(shown)} results. Consider using a more specific path or pattern.)`;

const matchNote = (match: DisplayMatch): string => {
    const count = match.submatches.length;
    const hasSubmatchNote = count >= MIN_MATCH_NOTE_COUNT;
    const isLongLine = match.text.length > MAX_LINE_CHARS;
    const needsNote = hasSubmatchNote && isLongLine;

    if (!needsNote) return EMPTY;

    const shownCount = count < MAX_SUBMATCHES ? String(count) : `${String(count)}+`;

    return ` (${shownCount} matches, showing the first)`;
};

const toDisplayMatch = (match: SearchMatch, workspace: string): DisplayMatch => ({
    entry: {
        path: path.resolve(workspace, match.entry.path),
        type: "file"
    },
    line: match.line,
    submatches: match.submatches,
    text: match.text
});

const appendDisplayMatch = (state: RenderState, match: DisplayMatch, budget: number): boolean => {
    const next = state.current === match.entry.path ? [] : [...(state.current ? [EMPTY] : []), `${match.entry.path}:`];

    next.push(`  Line ${String(match.line)}${matchNote(match)}: ${match.text}`);

    const size = next.reduce((total, line) => total + Buffer.byteLength(line) + NEXT_CHARACTER, STRING_START);

    if (state.bytes + size > budget) return false;

    state.bytes += size;
    state.lines.push(...next);
    state.current = match.entry.path;
    state.shown += NEXT_CHARACTER;

    return true;
};

const renderGrepMatches = (matches: SearchMatch[], truncated: boolean, workspace: string): GrepRenderResult => {
    const lines = matches.length === STRING_START ? ["No matches found"] : [`Found ${String(matches.length)} matches`];
    const state: RenderState = {
        bytes: Buffer.byteLength(lines[STRING_START] ?? EMPTY),
        current: EMPTY,
        lines,
        shown: STRING_START
    };

    const budget = MAX_OUTPUT_BYTES - Buffer.byteLength(`\n\n${notice(matches.length)}`);
    const displayMatches = matches.map((match) => toDisplayMatch(match, workspace));

    for (const match of displayMatches) {
        if (!appendDisplayMatch(state, match, budget)) break;
    }

    const cut = truncated || state.shown < displayMatches.length;

    if (cut) {
        state.lines.push(EMPTY, notice(state.shown));
    }

    return {
        content: state.lines.join(NEWLINE),
        truncated: cut
    };
};

const renderGlobEntries = (entries: SearchEntry[], truncated: boolean, workspace: string): string => {
    const lines =
        entries.length === STRING_START
            ? ["No files found"]
            : entries.map((entry) => path.resolve(workspace, entry.path));

    if (truncated) {
        lines.push(EMPTY, notice(entries.length));
    }

    return lines.join(NEWLINE);
};

export { renderGlobEntries, renderGrepMatches };
