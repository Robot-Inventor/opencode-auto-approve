import { MAX_LINE_CHARS, MAX_SUBMATCHES, type SearchEntry, type SearchMatch } from "./search";
import type { HostProcessResult } from "./host-process";
import path from "node:path";
import { platform } from "./platform";

const MAX_OUTPUT_BYTES = 51_200;
const STRING_START = 0;
const NEXT_CHARACTER = 1;
const MIN_MATCH_NOTE_COUNT = 2;
const EMPTY = "";
const NEWLINE = "\n";
const EXIT_SUCCESS = 0;
const EXIT_NO_MATCH = 1;
const EXIT_ERROR = 2;
const FILE_NOT_FOUND_OS_ERROR = 2;
const PATH_NOT_FOUND_OS_ERROR = 3;
const INVALID_GLOB_PREFIX = /^(?:rg: )?error parsing glob /u;
const OS_ERROR_PATTERN = /\(os error (?<code>\d+)\)/u;
const INVALID_REGEX_MESSAGES = ["regex parse error", "error parsing regex"] as const;

interface RenderState {
    budget: number;
    bytes: number;
    current: string;
    lines: string[];
    shown: number;
    workspace: string;
}

const notice = (shown: number): string =>
    `(Results are truncated: showing first ${String(shown)} results. Consider using a more specific path or pattern.)`;

const matchNote = ({ submatches, text }: SearchMatch): string => {
    const count = submatches.length;

    if (count < MIN_MATCH_NOTE_COUNT || text.length <= MAX_LINE_CHARS) return EMPTY;

    const shownCount = count < MAX_SUBMATCHES ? String(count) : `${String(count)}+`;

    return ` (${shownCount} matches, showing the first)`;
};

const appendDisplayMatch = (state: RenderState, match: SearchMatch): boolean => {
    const displayPath = path.resolve(state.workspace, match.entry.path);
    const next = state.current === displayPath ? [] : [...(state.current ? [EMPTY] : []), `${displayPath}:`];

    next.push(`  Line ${String(match.line)}${matchNote(match)}: ${match.text}`);

    const size = next.reduce((total, line) => total + Buffer.byteLength(line) + NEXT_CHARACTER, STRING_START);

    if (state.bytes + size > state.budget) return false;

    state.bytes += size;
    state.lines.push(...next);
    state.current = displayPath;
    state.shown += NEXT_CHARACTER;

    return true;
};

const renderGrepMatches = (
    matches: SearchMatch[],
    truncated: boolean,
    workspace: string
): { content: string; truncated: boolean } => {
    const lines = matches.length === STRING_START ? ["No matches found"] : [`Found ${String(matches.length)} matches`];
    const state: RenderState = {
        budget: MAX_OUTPUT_BYTES - Buffer.byteLength(`\n\n${notice(matches.length)}`),
        bytes: Buffer.byteLength(lines[STRING_START] ?? EMPTY),
        current: EMPTY,
        lines,
        shown: STRING_START,
        workspace
    };

    for (const match of matches) {
        if (!appendDisplayMatch(state, match)) break;
    }

    const cut = truncated || state.shown < matches.length;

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

interface ValidateExitOptions {
    displayPath: string;
    globErrorLabel: "include" | "pattern";
    hasOutput: () => boolean;
}

const validatePathError = (result: HostProcessResult, options: ValidateExitOptions): void => {
    const codeText = OS_ERROR_PATTERN.exec(result.stderr)?.groups?.["code"];
    const parsedCode = typeof codeText === "string" ? Number(codeText) : Number.NaN;
    const code = Number.isInteger(parsedCode) ? parsedCode : null;

    if (code === FILE_NOT_FOUND_OS_ERROR || code === PATH_NOT_FOUND_OS_ERROR) {
        throw new Error(`Search path does not exist: ${options.displayPath}`);
    }

    if (code !== null && platform.notDirectoryErrorCodes.includes(code)) {
        throw new Error(`Search path is not a directory: ${options.displayPath}`);
    }

    throw new Error(`Unable to access search path: ${options.displayPath}`);
};

const validateExit = (result: HostProcessResult, options: ValidateExitOptions): void => {
    const stderr = result.stderr.trim();

    if (result.exitCode === EXIT_ERROR) {
        const invalidGlob = INVALID_GLOB_PREFIX.exec(result.stderr);

        if (invalidGlob !== null) {
            const detail = result.stderr.slice(invalidGlob[0].length).trimEnd();

            throw new Error(`Invalid glob in ${options.globErrorLabel} ${detail}`);
        }

        if (INVALID_REGEX_MESSAGES.some((message) => result.stderr.includes(message))) {
            throw new Error(`Invalid regex pattern: ${stderr}`);
        }

        if (!options.hasOutput()) {
            validatePathError(result, options);
        }

        throw new Error(stderr || `ripgrep failed with code ${String(EXIT_ERROR)}`);
    }

    if (result.exitCode === EXIT_NO_MATCH && stderr !== "") throw new Error(stderr);

    const isKnown = result.exitCode === EXIT_SUCCESS || result.exitCode === EXIT_NO_MATCH;

    if (!isKnown) throw new Error(stderr || `ripgrep failed with code ${String(result.exitCode)}`);
};

export { renderGlobEntries, renderGrepMatches, validateExit, type ValidateExitOptions };
