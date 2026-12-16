import { type SearchEntry, type SearchMatch, normalizePath, parseGrepMatch } from "./search-parse";
import type { HostProcessResult } from "./host-process";
import type { MxcRuntime } from "./sandbox";
import { isAlwaysBlockedPathPair } from "./sensitive-paths";
import path from "node:path";
import { resolveRealPath } from "./path-policy";
import { resolveRipgrepExecutable } from "./shell";

const SEARCH_TIMEOUT_MS = 30_000;
const MILLISECONDS_PER_SECOND = 1000;
const EXIT_SUCCESS = 0;
const EXIT_NO_MATCH = 1;
const EXIT_ERROR = 2;
const EMPTY = "";
const FILE_NOT_FOUND_OS_ERROR = 2;
const PATH_NOT_FOUND_OS_ERROR = 3;
const NOT_DIRECTORY_OS_ERROR = 267;
const INVALID_GLOB_PREFIX = /^(?:rg: )?error parsing glob /u;
const OS_ERROR_PATTERN = /\(os error (?<code>\d+)\)/u;
const INVALID_REGEX_MESSAGES = ["regex parse error", "error parsing regex"] as const;

interface GlobCollectorState {
    cwd: string;
    entries: SearchEntry[];
    limit: number;
    realWorkspace: string;
    truncated: boolean;
    workspace: string;
}

interface GrepCollectorState {
    cwd: string;
    limit: number;
    matches: SearchMatch[];
    realWorkspace: string;
    truncated: boolean;
    workspace: string;
}

interface ValidateExitOptions {
    displayPath: string;
    globErrorLabel: "include" | "pattern";
    hasOutput: () => boolean;
}

interface RipgrepRunOptions extends ValidateExitOptions {
    args: string[];
    cwd: string;
    onStdoutLine: (line: string) => boolean;
    runtime: MxcRuntime;
    signal: AbortSignal;
}

const parseOsError = (stderr: string): number | null => {
    const codeText = OS_ERROR_PATTERN.exec(stderr)?.groups?.["code"];

    if (typeof codeText !== "string") return null;

    const code = Number(codeText);

    return Number.isInteger(code) ? code : null;
};

const validatePathError = (result: HostProcessResult, options: ValidateExitOptions): void => {
    const code = parseOsError(result.stderr);
    const isMissing = code === FILE_NOT_FOUND_OS_ERROR || code === PATH_NOT_FOUND_OS_ERROR;

    if (isMissing) {
        throw new Error(`Search path does not exist: ${options.displayPath}`);
    }

    if (code === NOT_DIRECTORY_OS_ERROR) {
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

    const isSuccess = result.exitCode === EXIT_SUCCESS;
    const isNoMatch = result.exitCode === EXIT_NO_MATCH;
    const isHandledError = result.exitCode === EXIT_ERROR;
    const isKnownResult = isSuccess || isNoMatch || isHandledError;

    if (isNoMatch && stderr !== EMPTY) throw new Error(stderr);

    if (!isKnownResult) {
        throw new Error(stderr || `ripgrep failed with code ${String(result.exitCode)}`);
    }
};

const runRipgrep = async (options: RipgrepRunOptions): Promise<HostProcessResult> => {
    const executable = resolveRipgrepExecutable();
    const result = await options.runtime.run({
        args: options.args,
        cwd: options.cwd,
        executable,
        onStdoutLine: options.onStdoutLine,
        signal: options.signal,
        timeoutMs: SEARCH_TIMEOUT_MS
    });

    if (result.cancelled) throw new Error("Search cancelled.");

    if (result.timedOut) {
        const seconds = SEARCH_TIMEOUT_MS / MILLISECONDS_PER_SECOND;

        throw new Error(
            `Search timed out after ${String(seconds)} seconds. Consider using a more specific path or pattern.`
        );
    }

    if (!result.stoppedEarly) {
        validateExit(result, options);
    }

    return result;
};

const collectGrepLine = (state: GrepCollectorState, line: string): boolean => {
    if (line === EMPTY) return false;

    const match = parseGrepMatch(line, state.cwd, state.workspace);

    if (match === null) return false;

    const absolute = path.resolve(state.workspace, match.entry.path);
    const resolved = resolveRealPath(absolute);

    if (
        isAlwaysBlockedPathPair({
            realWorkspace: state.realWorkspace,
            requested: absolute,
            resolved,
            workspace: state.workspace
        })
    ) {
        return false;
    }

    if (state.matches.length >= state.limit) {
        state.truncated = true;

        return true;
    }

    state.matches.push(match);

    return false;
};

const collectGlobLine = (state: GlobCollectorState, line: string): boolean => {
    if (line === EMPTY) return false;

    const normalized = normalizePath(line);
    const absolute = path.resolve(state.cwd, normalized);
    const resolved = resolveRealPath(absolute);

    if (
        isAlwaysBlockedPathPair({
            realWorkspace: state.realWorkspace,
            requested: absolute,
            resolved,
            workspace: state.workspace
        })
    ) {
        return false;
    }

    if (state.entries.length >= state.limit) {
        state.truncated = true;

        return true;
    }

    state.entries.push({
        path: path.relative(state.workspace, absolute),
        type: "file"
    });

    return false;
};

export { collectGlobLine, collectGrepLine, runRipgrep, type GlobCollectorState, type GrepCollectorState };
