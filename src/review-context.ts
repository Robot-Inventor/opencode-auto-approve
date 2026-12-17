import {
    MAX_COMMAND_LENGTH,
    MAX_INPUT_LENGTH,
    MAX_OUTPUT_LENGTH,
    MAX_TOOL_HISTORY_LENGTH,
    NO_PART_LIMIT,
    PRIOR_TOOLS_NOTICE,
    type PriorToolRecord,
    type SessionContextMessage,
    type SessionToolPart,
    collectAssistantTools,
    selectToolHistory
} from "./review-context-format";

interface HumanMessage {
    seq: number;
    text: string;
}

interface PriorTools {
    notice: string;
    omittedEarlierToolCount: number;
    records: PriorToolRecord[];
}

interface ReviewEvidence {
    cwd: string;
    home: string;
    humanMessages: HumanMessage[];
    os: string;
    pendingAction: {
        command: string;
    };
    priorTools: PriorTools;
    shell: string;
    workspace: string;
}

interface ReviewTarget {
    messageID: string;
    toolCallID: string;
}

interface BuildReviewEvidenceInput {
    os: string;
    shell: string;
    cwd: string;
    workspace: string;
    home: string;
    command: string;
    messages: readonly SessionContextMessage[];
    target: ReviewTarget;
}

type BuildReviewEvidenceFailure = "compacted" | "invalid_context" | "missing_target";

type BuildReviewEvidenceResult =
    | {
          ok: true;
          evidence: ReviewEvidence;
      }
    | {
          ok: false;
          reason: BuildReviewEvidenceFailure;
      };

interface LocatedTarget {
    message: SessionContextMessage;
    messageIndex: number;
    partIndex: number;
}

type LocatedTargetResult =
    | {
          ok: true;
          target: LocatedTarget;
      }
    | {
          ok: false;
          reason: BuildReviewEvidenceFailure;
      };

interface CollectedContextResult {
    ok: true;
    humanMessages: HumanMessage[];
    toolRecords: PriorToolRecord[];
}

type CollectContextResult =
    | CollectedContextResult
    | {
          ok: false;
          reason: BuildReviewEvidenceFailure;
      };

const STRING_START = 0;
const INDEX_INCREMENT = 1;
const NOT_FOUND_INDEX = -1;
const FAILURE_COMPACTED = "compacted";
const FAILURE_INVALID_CONTEXT = "invalid_context";
const FAILURE_MISSING_TARGET = "missing_target";

const locateTarget = (input: BuildReviewEvidenceInput): LocatedTargetResult => {
    const targetMessageIndex = input.messages.findIndex(
        (message) => message.type === "assistant" && message.id === input.target.messageID
    );

    if (targetMessageIndex === NOT_FOUND_INDEX) return { ok: false, reason: FAILURE_MISSING_TARGET };

    const targetMessage = input.messages[targetMessageIndex];

    if (typeof targetMessage === "undefined") return { ok: false, reason: FAILURE_MISSING_TARGET };

    const compacted = input.messages
        .slice(STRING_START, targetMessageIndex)
        .some((message) => message.type === "compaction" && message.status === "completed");

    if (compacted) return { ok: false, reason: FAILURE_COMPACTED };

    const { content } = targetMessage;

    if (typeof content === "undefined") return { ok: false, reason: FAILURE_MISSING_TARGET };

    const targetPartIndex = content.findIndex((part) => part.type === "tool" && part.id === input.target.toolCallID);

    if (targetPartIndex === NOT_FOUND_INDEX) return { ok: false, reason: FAILURE_MISSING_TARGET };

    return {
        ok: true,
        target: {
            message: targetMessage,
            messageIndex: targetMessageIndex,
            partIndex: targetPartIndex
        }
    };
};

const collectPriorContext = (
    messages: readonly SessionContextMessage[],
    target: LocatedTarget
): CollectContextResult => {
    const humanMessages: HumanMessage[] = [];
    const toolRecords: PriorToolRecord[] = [];

    for (let messageIndex = STRING_START; messageIndex <= target.messageIndex; messageIndex += INDEX_INCREMENT) {
        const message = messages[messageIndex];

        if (typeof message === "undefined") return { ok: false, reason: FAILURE_INVALID_CONTEXT };

        if (message.type === "user") {
            if (typeof message.text !== "string") return { ok: false, reason: FAILURE_INVALID_CONTEXT };

            humanMessages.push({
                seq: messageIndex + INDEX_INCREMENT,
                text: message.text
            });
        } else if (message.type === "assistant") {
            const partLimit = messageIndex === target.messageIndex ? target.partIndex : NO_PART_LIMIT;

            collectAssistantTools({
                message,
                messageIndex,
                partLimit,
                records: toolRecords
            });
        }
    }

    return {
        humanMessages,
        ok: true,
        toolRecords
    };
};

const buildReviewEvidence = (input: BuildReviewEvidenceInput): BuildReviewEvidenceResult => {
    const located = locateTarget(input);

    if (!located.ok) return located;

    const collected = collectPriorContext(input.messages, located.target);

    if (!collected.ok) return collected;

    const selectedTools = selectToolHistory(collected.toolRecords);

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
                omittedEarlierToolCount: selectedTools.omittedEarlierToolCount,
                records: selectedTools.records
            },
            shell: input.shell,
            workspace: input.workspace
        },
        ok: true
    };
};

export {
    MAX_COMMAND_LENGTH,
    MAX_INPUT_LENGTH,
    MAX_OUTPUT_LENGTH,
    MAX_TOOL_HISTORY_LENGTH,
    PRIOR_TOOLS_NOTICE,
    buildReviewEvidence,
    type BuildReviewEvidenceInput,
    type ReviewEvidence,
    type SessionContextMessage,
    type SessionToolPart
};
