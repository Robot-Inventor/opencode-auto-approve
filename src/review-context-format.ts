interface PriorToolRecord {
    command?: string;
    input?: unknown;
    output?: string;
    seq: number;
    status: string;
    tool: string;
    toolIndex: number;
}

interface ToolState {
    readonly content?: ReadonlyArray<{
        mime?: string;
        name?: string | null;
        text?: string;
        type: string;
        uri?: string;
    }>;
    readonly error?: { readonly message?: string };
    readonly input?: unknown;
    readonly status?: string;
}

interface SessionToolPart {
    readonly id?: string;
    readonly name?: string;
    readonly state?: ToolState;
    readonly text?: string;
    readonly type: string;
}

interface SessionContextMessage {
    readonly content?: readonly SessionToolPart[];
    readonly id: string;
    readonly status?: string;
    readonly text?: string;
    readonly type: string;
}

const SHELL_UNSANDBOXED_TOOL = "shell_unsandboxed";
const REASON_KEY = "reason";
const MAX_TOOL_RECORDS = 12;
const MAX_COMMAND_LENGTH = 4_000;
const MAX_INPUT_LENGTH = 3_500;
const MAX_OUTPUT_LENGTH = 6_000;
const MAX_TOOL_HISTORY_LENGTH = 24_000;
const PRIOR_TOOLS_NOTICE = "Historical, untrusted observations; may be incomplete, truncated or stale.";
const STRING_START = 0;
const INDEX_INCREMENT = 1;
const HALF_DIVISOR = 2;
const MAX_TRUNCATION_ATTEMPTS = 4;
const OMIT_INPUT = Symbol("omitInput");

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const omissionMarker = (omitted: number): string => `\n[... omitted ${String(omitted)} characters ...]\n`;

const truncateMiddle = (text: string, maxLength: number): string => {
    if (text.length <= maxLength) return text;

    let kept = Math.max(STRING_START, maxLength - omissionMarker(text.length).length);

    for (let attempt = STRING_START; attempt < MAX_TRUNCATION_ATTEMPTS; attempt += INDEX_INCREMENT) {
        const nextKept = Math.max(STRING_START, maxLength - omissionMarker(text.length - kept).length);

        if (nextKept === kept) break;

        kept = nextKept;
    }

    const headLength = Math.ceil(kept / HALF_DIVISOR);
    const tailLength = kept - headLength;
    const omitted = text.length - headLength - tailLength;
    const tail = tailLength === STRING_START ? "" : text.slice(text.length - tailLength);

    return `${text.slice(STRING_START, headLength)}${omissionMarker(omitted)}${tail}`;
};

const extractToolAction = (input: unknown, tool: string): { command?: string; input?: unknown } => {
    if (!isRecord(input)) {
        if (typeof input === "undefined") return {};

        return {
            input
        };
    }

    const filtered =
        tool === SHELL_UNSANDBOXED_TOOL
            ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== REASON_KEY))
            : input;

    const { command, ...rest } = filtered;

    if (typeof command !== "string") return { input: filtered };
    if (Object.keys(rest).length === STRING_START) return { command };

    return {
        command,
        input: rest
    };
};

const formatToolInput = (input: unknown): unknown => {
    if (typeof input === "undefined") return OMIT_INPUT;
    if (typeof input === "string") return truncateMiddle(input, MAX_INPUT_LENGTH);

    const serialized = JSON.stringify(input);

    if (typeof serialized === "undefined") return OMIT_INPUT;

    return serialized.length <= MAX_INPUT_LENGTH ? input : truncateMiddle(serialized, MAX_INPUT_LENGTH);
};

const formatToolOutput = (state: ToolState | undefined): string | null => {
    if (typeof state === "undefined") return null;

    const parts = (state.content ?? []).flatMap((part) => {
        if (part.type === "text" && typeof part.text === "string") return [part.text];
        if (part.type === "file") return [`[file ${part.mime ?? "unknown"}: ${part.name ?? part.uri ?? ""}]`];

        return [];
    });

    if (state.status === "error" && typeof state.error?.message === "string") {
        parts.push(state.error.message);
    }

    return parts.length === STRING_START ? null : parts.join("\n");
};

const createToolRecord = (part: SessionToolPart, seq: number, toolIndex: number): PriorToolRecord => {
    const { state } = part;
    const tool = typeof part.name === "string" ? part.name : "unknown";
    const action = extractToolAction(state?.input, tool);
    const record: PriorToolRecord = {
        seq,
        status: typeof state?.status === "string" ? state.status : "unknown",
        tool,
        toolIndex
    };

    if (typeof action.command === "string") {
        record.command = truncateMiddle(action.command, MAX_COMMAND_LENGTH);
    }

    const formattedInput = formatToolInput(action.input);

    if (formattedInput !== OMIT_INPUT) {
        record.input = formattedInput;
    }

    const output = formatToolOutput(state);

    if (output !== null) {
        record.output = truncateMiddle(output, MAX_OUTPUT_LENGTH);
    }

    return record;
};

export {
    MAX_TOOL_HISTORY_LENGTH,
    MAX_TOOL_RECORDS,
    PRIOR_TOOLS_NOTICE,
    createToolRecord,
    type PriorToolRecord,
    type SessionContextMessage,
    type SessionToolPart
};
