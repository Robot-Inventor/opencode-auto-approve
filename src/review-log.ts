import type { Decision } from "./review-decision";
import { Error as ToolError } from "@opencode/plugin/promise/tool";
import type { ToolResponse } from "./unsandboxed-background";

type ContextErrorDetail = "compacted" | "invalid_context" | "missing_target" | "unavailable";

type ReviewFailure =
    | {
          body: string;
          reason: "http_error";
          status: number;
      }
    | {
          body: string;
          reason: "invalid_json" | "model_mismatch" | "schema_mismatch";
      }
    | {
          reason: "network_error" | "timeout";
      }
    | {
          detail: ContextErrorDetail;
          reason: "context_error";
      };

interface ReviewSuccessRecord {
    decision: Decision;
    ok: true;
    response: unknown;
}

interface ReviewFailureRecord {
    failure: ReviewFailure;
    ok: false;
}

type ReviewRecord = ReviewFailureRecord | ReviewSuccessRecord;

interface ReviewLog {
    record(sessionID: string, toolCallID: string, record: ReviewRecord): void;
    take(sessionID: string, toolCallID: string): ReviewRecord | undefined;
}

const createReviewLog = (): ReviewLog => {
    const records = new Map<string, ReviewRecord>();
    const keyOf = (sessionID: string, toolCallID: string): string => JSON.stringify([sessionID, toolCallID]);

    return {
        record: (sessionID, toolCallID, record): void => {
            records.set(keyOf(sessionID, toolCallID), record);
        },
        take: (sessionID, toolCallID): ReviewRecord | undefined => {
            const key = keyOf(sessionID, toolCallID);
            const record = records.get(key);

            records.delete(key);

            return record;
        }
    };
};

const withReviewMetadata = (result: ToolResponse, review: ReviewRecord | undefined): ToolResponse => {
    if (typeof review === "undefined") return result;

    return {
        ...result,
        metadata: {
            ...result.metadata,
            autoApprove: review
        }
    };
};

const attachReviewToError = (error: unknown, review: ReviewRecord | undefined): unknown => {
    if (typeof review === "undefined") return error;

    const metadata = {
        autoApprove: review
    } as const;

    if (error instanceof ToolError) {
        return new ToolError({
            error: error.error,
            message: error.message,
            metadata: {
                ...error.metadata,
                ...metadata
            }
        });
    }

    return new ToolError({
        error,
        message: error instanceof Error ? error.message : String(error),
        metadata
    });
};

export {
    attachReviewToError,
    createReviewLog,
    withReviewMetadata,
    type ContextErrorDetail,
    type ReviewFailure,
    type ReviewLog
};
