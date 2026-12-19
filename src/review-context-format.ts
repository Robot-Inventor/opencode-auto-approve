interface PriorToolRecord {
    seq: number;
    toolIndex: number;
    tool: string;
    status: string;
    command?: string;
    input?: unknown;
    output?: string;
}

interface ToolContentPart {
    readonly mime?: string;
    readonly name?: string | null;
    readonly text?: string;
    readonly type: string;
    readonly uri?: string;
}

interface ToolState {
    readonly content?: readonly ToolContentPart[];
    readonly error?: {
        readonly message?: string;
    };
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

interface ExtractedToolAction {
    command?: string;
    input?: unknown;
}

interface FormattedToolInput {
    hasValue: boolean;
    value?: unknown;
}

interface CollectAssistantToolsInput {
    message: SessionContextMessage;
    messageIndex: number;
    partLimit: number;
    records: PriorToolRecord[];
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
const NO_CHARACTERS = 0;
const INDEX_INCREMENT = 1;
const HALF_DIVISOR = 2;
const MAX_TRUNCATION_ATTEMPTS = 4;
const NO_PART_LIMIT = -1;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const omissionMarker = (omitted: number): string => `\n[... omitted ${String(omitted)} characters ...]\n`;

const truncateMiddle = (text: string, maxLength: number): string => {
    if (text.length <= maxLength) return text;

    let kept = Math.max(NO_CHARACTERS, maxLength - omissionMarker(text.length).length);

    for (let attempt = STRING_START; attempt < MAX_TRUNCATION_ATTEMPTS; attempt += INDEX_INCREMENT) {
        const omitted = text.length - kept;
        const nextKept = Math.max(NO_CHARACTERS, maxLength - omissionMarker(omitted).length);

        if (nextKept === kept) break;

        kept = nextKept;
    }

    const headLength = Math.ceil(kept / HALF_DIVISOR);
    const tailLength = kept - headLength;
    const omitted = text.length - headLength - tailLength;
    const tail = tailLength === NO_CHARACTERS ? "" : text.slice(text.length - tailLength);

    return `${text.slice(STRING_START, headLength)}${omissionMarker(omitted)}${tail}`;
};

const omitToolReason = (input: Record<string, unknown>, tool: string): Record<string, unknown> => {
    if (tool !== SHELL_UNSANDBOXED_TOOL) return input;

    return Object.fromEntries(Object.entries(input).filter(([key]) => key !== REASON_KEY));
};

const extractToolAction = (input: unknown, tool: string): ExtractedToolAction => {
    if (!isRecord(input)) {
        if (typeof input === "undefined") return {};

        return {
            input
        };
    }

    const filtered = omitToolReason(input, tool);
    const { command, ...rest } = filtered;

    if (typeof command !== "string") return { input: filtered };
    if (Object.keys(rest).length === NO_CHARACTERS) return { command };

    return {
        command,
        input: rest
    };
};

const formatToolInput = (input: unknown): FormattedToolInput => {
    if (typeof input === "undefined") return { hasValue: false };

    if (typeof input === "string") {
        return {
            hasValue: true,
            value: truncateMiddle(input, MAX_INPUT_LENGTH)
        };
    }

    const serialized = JSON.stringify(input);

    if (typeof serialized === "undefined") return { hasValue: false };

    if (serialized.length <= MAX_INPUT_LENGTH) {
        return {
            hasValue: true,
            value: input
        };
    }

    return {
        hasValue: true,
        value: truncateMiddle(serialized, MAX_INPUT_LENGTH)
    };
};

const formatToolOutput = (state: ToolState | undefined): string | null => {
    if (typeof state === "undefined") return null;

    const parts: string[] = [];
    const { content } = state;

    if (typeof content !== "undefined") {
        for (const part of content) {
            if (part.type === "text" && typeof part.text === "string") {
                parts.push(part.text);
            } else if (part.type === "file") {
                parts.push(`[file ${part.mime ?? "unknown"}: ${part.name ?? part.uri ?? ""}]`);
            }
        }
    }

    if (state.status === "error" && typeof state.error?.message === "string") {
        parts.push(state.error.message);
    }

    return parts.length === NO_CHARACTERS ? null : parts.join("\n");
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

    if (formattedInput.hasValue) {
        record.input = formattedInput.value;
    }

    const output = formatToolOutput(state);

    if (output !== null) {
        record.output = truncateMiddle(output, MAX_OUTPUT_LENGTH);
    }

    return record;
};

const collectAssistantTools = ({ message, messageIndex, partLimit, records }: CollectAssistantToolsInput): void => {
    const { content } = message;

    if (typeof content === "undefined") return;

    const end = partLimit === NO_PART_LIMIT ? content.length : Math.min(partLimit, content.length);
    let toolIndex = STRING_START;

    for (let partIndex = STRING_START; partIndex < end; partIndex += INDEX_INCREMENT) {
        const part = content[partIndex];

        if (part?.type === "tool") {
            records.push(createToolRecord(part, messageIndex + INDEX_INCREMENT, toolIndex));
            toolIndex += INDEX_INCREMENT;
        }
    }
};

const selectToolHistory = (
    records: readonly PriorToolRecord[]
): { records: PriorToolRecord[]; omittedEarlierToolCount: number } => {
    const recent = records.slice(-MAX_TOOL_RECORDS);
    const kept: PriorToolRecord[] = [];

    for (let index = recent.length - INDEX_INCREMENT; index >= STRING_START; index -= INDEX_INCREMENT) {
        const candidate = recent[index];

        if (typeof candidate !== "undefined") {
            if (JSON.stringify([candidate, ...kept]).length > MAX_TOOL_HISTORY_LENGTH) break;

            kept.unshift(candidate);
        }
    }

    return {
        omittedEarlierToolCount: records.length - kept.length,
        records: kept
    };
};

export {
    MAX_COMMAND_LENGTH,
    MAX_INPUT_LENGTH,
    MAX_OUTPUT_LENGTH,
    MAX_TOOL_HISTORY_LENGTH,
    NO_PART_LIMIT,
    PRIOR_TOOLS_NOTICE,
    collectAssistantTools,
    selectToolHistory,
    type PriorToolRecord,
    type SessionContextMessage,
    type SessionToolPart
};
