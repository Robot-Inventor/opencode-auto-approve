import {
    MAX_TOOL_HISTORY_LENGTH,
    MAX_TOOL_RECORDS,
    PRIOR_TOOLS_NOTICE,
    type PriorToolRecord,
    type SessionContextMessage,
    type SessionToolPart,
    createToolRecord
} from "./review-context-format";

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

type BuildReviewEvidenceFailure = "compacted" | "invalid_context" | "missing_target";

type BuildReviewEvidenceResult =
    | { ok: true; evidence: ReviewEvidence }
    | { ok: false; reason: BuildReviewEvidenceFailure };

interface LocatedTarget {
    message: SessionContextMessage;
    messageIndex: number;
    partIndex: number;
}

const STRING_START = 0;
const INDEX_INCREMENT = 1;

const isCompactedMessage = (message: SessionContextMessage): boolean =>
    message.type === "compaction" && message.status === "completed";

const locateTarget = (input: BuildReviewEvidenceInput): LocatedTarget | null => {
    const messageIndex = input.messages.findIndex(
        (message) => message.type === "assistant" && message.id === input.target.messageID
    );

    const message = input.messages[messageIndex];

    if (messageIndex < STRING_START || typeof message === "undefined") return null;
    if (typeof message.content === "undefined") return null;

    const partIndex = message.content.findIndex((part) => part.type === "tool" && part.id === input.target.toolCallID);

    if (partIndex < STRING_START) return null;

    return {
        message,
        messageIndex,
        partIndex
    };
};

const collectPriorContext = (
    input: BuildReviewEvidenceInput,
    target: LocatedTarget
):
    | { humanMessages: Array<{ seq: number; text: string }>; toolRecords: PriorToolRecord[] }
    | "compacted"
    | "invalid_context" => {
    const humanMessages: Array<{ seq: number; text: string }> = [];
    const toolRecords: PriorToolRecord[] = [];
    const priorMessages = input.messages.slice(STRING_START, target.messageIndex);

    if (priorMessages.some(isCompactedMessage) || input.rootMessages?.some(isCompactedMessage)) return "compacted";

    for (const [index, message] of (input.rootMessages ?? priorMessages).entries()) {
        if (message.type === "user") {
            if (typeof message.text !== "string") return "invalid_context";

            humanMessages.push({ seq: index + INDEX_INCREMENT, text: message.text });
        }
    }

    for (let messageIndex = STRING_START; messageIndex <= target.messageIndex; messageIndex += INDEX_INCREMENT) {
        const message = input.messages[messageIndex];

        if (typeof message === "undefined") return "invalid_context";

        if (message.type === "assistant" && typeof message.content !== "undefined") {
            const end =
                messageIndex === target.messageIndex
                    ? Math.min(target.partIndex, message.content.length)
                    : message.content.length;

            const parts = message.content.slice(STRING_START, end).filter((part) => part.type === "tool");

            for (const [toolIndex, part] of parts.entries()) {
                toolRecords.push(createToolRecord(part, messageIndex + INDEX_INCREMENT, toolIndex));
            }
        }
    }

    return {
        humanMessages,
        toolRecords
    };
};

const buildReviewEvidence = (input: BuildReviewEvidenceInput): BuildReviewEvidenceResult => {
    const located = locateTarget(input);

    if (located === null) return { ok: false, reason: "missing_target" };

    const collected = collectPriorContext(input, located);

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
