import {
    COMMAND,
    TARGET_MESSAGE_ID,
    TARGET_REASON,
    createCompletedTool,
    createInput,
    createRunningTool,
    createTargetMessage,
    createTargetTool,
    createUserMessage
} from "./review-context-test-helpers";
import { type SessionContextMessage, buildReviewEvidence } from "./review-context";
import { describe, expect, test } from "vitest";

const MANY_HUMAN_MESSAGES = 25;
const FIRST_MESSAGE_SEQ = 1;
const SECOND_MESSAGE_SEQ = 2;
const THIRD_MESSAGE_SEQ = 3;
const FOURTH_MESSAGE_SEQ = 4;
const NO_OMITTED_TOOLS = 0;
const INITIAL_TOOL_INDEX = 0;
const INDEX_START = 0;
const INDEX_STEP = 1;

describe("buildReviewEvidence context boundaries", () => {
    test("includes all human messages and only prior tool calls before the pending request", () => {
        const messages: SessionContextMessage[] = [
            createUserMessage("m1", "List the files"),
            {
                content: [
                    {
                        text: "hidden reasoning",
                        type: "reasoning"
                    },
                    {
                        text: "I will inspect the directory",
                        type: "text"
                    },
                    createCompletedTool("call_1", "dir", "file.txt")
                ],
                id: "m2",
                type: "assistant"
            },
            createUserMessage("m3", "Delete the temporary file"),
            {
                content: [
                    createRunningTool("call_2", "echo previous"),
                    createTargetTool(),
                    createCompletedTool("call_after_target", "echo after target", "after output")
                ],
                id: TARGET_MESSAGE_ID,
                type: "assistant"
            },
            createUserMessage("m5", "Never mind"),
            {
                content: [createCompletedTool("call_later", "echo later", "later output")],
                id: "m6",
                type: "assistant"
            }
        ];

        const result = buildReviewEvidence(createInput(messages));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        expect(result.evidence.humanMessages.map((message) => [message.seq, message.text])).toEqual([
            [FIRST_MESSAGE_SEQ, "List the files"],
            [THIRD_MESSAGE_SEQ, "Delete the temporary file"]
        ]);

        expect(result.evidence.priorTools.records).toEqual([
            {
                command: "dir",
                output: "file.txt",
                seq: SECOND_MESSAGE_SEQ,
                status: "completed",
                tool: "shell",
                toolIndex: INITIAL_TOOL_INDEX
            },
            {
                command: "echo previous",
                seq: FOURTH_MESSAGE_SEQ,
                status: "running",
                tool: "shell",
                toolIndex: INITIAL_TOOL_INDEX
            }
        ]);

        expect(result.evidence.priorTools.omittedEarlierToolCount).toBe(NO_OMITTED_TOOLS);
        expect(result.evidence.pendingAction.command).toBe(COMMAND);
        expect(JSON.stringify(result.evidence)).not.toContain("hidden reasoning");
        expect(JSON.stringify(result.evidence)).not.toContain("I will inspect the directory");
        expect(JSON.stringify(result.evidence)).not.toContain("echo after target");
        expect(JSON.stringify(result.evidence)).not.toContain("Never mind");
        expect(JSON.stringify(result.evidence)).not.toContain(TARGET_REASON);
    });
});

describe("buildReviewEvidence tool input filtering", () => {
    test("omits reasons of prior shell_unsandboxed calls from tool records", () => {
        const priorReason = "Temporary internal justification that must not reach Jev";
        const messages: SessionContextMessage[] = [
            createUserMessage("m1", "Clean the workspace"),
            {
                content: [
                    {
                        id: "call_prior_unsandboxed",
                        name: "shell_unsandboxed",
                        state: {
                            input: {
                                background: false,
                                command: "del temp.txt",
                                reason: priorReason,
                                workdir: "subdir"
                            },
                            status: "completed"
                        },
                        type: "tool"
                    }
                ],
                id: "m2",
                type: "assistant"
            },
            createTargetMessage()
        ];

        const result = buildReviewEvidence(createInput(messages));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        expect(result.evidence.priorTools.records).toEqual([
            {
                command: "del temp.txt",
                input: {
                    background: false,
                    workdir: "subdir"
                },
                seq: SECOND_MESSAGE_SEQ,
                status: "completed",
                tool: "shell_unsandboxed",
                toolIndex: INITIAL_TOOL_INDEX
            }
        ]);

        expect(JSON.stringify(result.evidence)).not.toContain(priorReason);
    });
});

describe("buildReviewEvidence human history", () => {
    test("preserves every human message regardless of session length", () => {
        const messages: SessionContextMessage[] = [];
        const lastIndex = MANY_HUMAN_MESSAGES - INDEX_STEP;

        for (let index = INDEX_START; index < MANY_HUMAN_MESSAGES; index += INDEX_STEP) {
            messages.push(createUserMessage(`m${String(index)}`, `instruction ${String(index)}`));
        }

        messages.push(createTargetMessage());

        const result = buildReviewEvidence(createInput(messages));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        expect(result.evidence.humanMessages).toHaveLength(MANY_HUMAN_MESSAGES);
        expect(result.evidence.humanMessages[INDEX_START]).toEqual({
            seq: FIRST_MESSAGE_SEQ,
            text: "instruction 0"
        });

        expect(result.evidence.humanMessages[lastIndex]).toEqual({
            seq: MANY_HUMAN_MESSAGES,
            text: `instruction ${String(lastIndex)}`
        });
    });
});

describe("buildReviewEvidence invalid context", () => {
    test("escalates when the active context is bounded by a completed compaction", () => {
        const messages: SessionContextMessage[] = [
            {
                id: "m0",
                status: "completed",
                type: "compaction"
            },
            createUserMessage("m1", "List files"),
            createTargetMessage()
        ];

        expect(buildReviewEvidence(createInput(messages))).toEqual({
            ok: false,
            reason: "compacted"
        });
    });

    test("does not treat a failed compaction as a history boundary", () => {
        const messages: SessionContextMessage[] = [
            {
                id: "m0",
                status: "failed",
                type: "compaction"
            },
            createUserMessage("m1", "List files"),
            createTargetMessage()
        ];

        expect(buildReviewEvidence(createInput(messages)).ok).toBe(true);
    });

    test("rejects context when the pending message or tool call is absent", () => {
        expect(buildReviewEvidence(createInput([createUserMessage("m1", "hello")]))).toEqual({
            ok: false,
            reason: "missing_target"
        });

        expect(
            buildReviewEvidence(
                createInput([
                    {
                        content: [createCompletedTool("different_call", "dir", "out")],
                        id: TARGET_MESSAGE_ID,
                        type: "assistant"
                    }
                ])
            )
        ).toEqual({
            ok: false,
            reason: "missing_target"
        });
    });
});
