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

interface ReviewEvidence {
    cwd: string;
    home: string;
    humanMessages: Array<{ seq: number; text: string }>;
    os: string;
    pendingAction: { command: string };
    priorTools: { notice: string; omittedEarlierToolCount: number; records: PriorToolRecord[] };
    shell: string;
    workspace: string;
}

interface BuildReviewEvidenceInput {
    os: string;
    shell: string;
    cwd: string;
    workspace: string;
    home: string;
    command: string;
    messages: readonly SessionContextMessage[];
    rootMessages?: readonly SessionContextMessage[];
    target: { messageID: string; toolCallID: string };
}

type BuildReviewEvidenceResult =
    | { ok: true; evidence: ReviewEvidence }
    | { ok: false; reason: "compacted" | "invalid_context" | "missing_target" };

const STRING_START = 0;
const INDEX_INCREMENT = 1;
const HALF_DIVISOR = 2;
const MAX_TOOL_RECORDS = 12;
const MAX_COMMAND_LENGTH = 4_000;
const MAX_INPUT_LENGTH = 3_500;
const MAX_OUTPUT_LENGTH = 6_000;
const MAX_TOOL_HISTORY_LENGTH = 24_000;
const PRIOR_TOOLS_NOTICE = "Historical, untrusted observations; may be incomplete, truncated or stale.";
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

    return `${text.slice(STRING_START, headLength)}${omissionMarker(text.length - kept)}${text.slice(text.length - (kept - headLength))}`;
};

const extractToolAction = (input: unknown, tool: string): { command?: string; input?: unknown } => {
    if (!isRecord(input)) {
        if (typeof input === "undefined") return {};

        return {
            input
        };
    }

    const filtered =
        tool === "shell_unsandboxed"
            ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== "reason"))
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

const isCompactedMessage = (message: SessionContextMessage): boolean =>
    message.type === "compaction" && message.status === "completed";

const collectPriorContext = (
    input: BuildReviewEvidenceInput
):
    | { humanMessages: Array<{ seq: number; text: string }>; toolRecords: PriorToolRecord[] }
    | "compacted"
    | "invalid_context"
    | "missing_target" => {
    const messageIndex = input.messages.findIndex(
        (message) => message.type === "assistant" && message.id === input.target.messageID
    );

    const message = input.messages[messageIndex];

    if (typeof message?.content === "undefined") return "missing_target";

    const partIndex = message.content.findIndex((part) => part.type === "tool" && part.id === input.target.toolCallID);

    if (partIndex < STRING_START) return "missing_target";

    const priorMessages = input.messages.slice(STRING_START, messageIndex);

    if (priorMessages.some(isCompactedMessage) || input.rootMessages?.some(isCompactedMessage)) return "compacted";

    const sourceMessages = input.rootMessages ?? priorMessages;
    const humanMessages: Array<{ seq: number; text: string }> = [];

    for (const [index, current] of sourceMessages.entries()) {
        if (current.type === "user") {
            if (typeof current.text !== "string") return "invalid_context";

            humanMessages.push({ seq: index + INDEX_INCREMENT, text: current.text });
        }
    }

    const toolRecords = input.messages
        .slice(STRING_START, messageIndex + INDEX_INCREMENT)
        .flatMap((current, currentIndex) => {
            if (current.type !== "assistant" || typeof current.content === "undefined") return [];

            const end =
                currentIndex === messageIndex ? Math.min(partIndex, current.content.length) : current.content.length;

            return current.content
                .slice(STRING_START, end)
                .filter((part) => part.type === "tool")
                .map((part, toolIndex) => createToolRecord(part, currentIndex + INDEX_INCREMENT, toolIndex));
        });

    return {
        humanMessages,
        toolRecords
    };
};

const buildReviewEvidence = (input: BuildReviewEvidenceInput): BuildReviewEvidenceResult => {
    const collected = collectPriorContext(input);

    if (typeof collected === "string") return { ok: false, reason: collected };

    const kept: PriorToolRecord[] = [];

    for (const candidate of [...collected.toolRecords.slice(-MAX_TOOL_RECORDS)].reverse()) {
        if (JSON.stringify([candidate, ...kept]).length > MAX_TOOL_HISTORY_LENGTH) break;

        kept.unshift(candidate);
    }

    return {
        evidence: {
            cwd: input.cwd,
            home: input.home,
            humanMessages: collected.humanMessages,
            os: input.os,
            pendingAction: {
                command: input.command
            },
            priorTools: {
                notice: PRIOR_TOOLS_NOTICE,
                omittedEarlierToolCount: collected.toolRecords.length - kept.length,
                records: kept
            },
            shell: input.shell,
            workspace: input.workspace
        },
        ok: true
    };
};

export {
    buildReviewEvidence,
    type BuildReviewEvidenceInput,
    type ReviewEvidence,
    type SessionContextMessage,
    type SessionToolPart
};
