import { type SessionContextMessage, type SessionToolPart, buildReviewEvidence } from "./review-context";
import { createCompletedTool, createInput, createTargetMessage } from "./review-context-test-helpers";
import { describe, expect, test } from "vitest";

const TOTAL_TOOLS = 15;
const RECENT_TOOL_COUNT = 12;
const OMITTED_TOOL_COUNT = 3;
const FIRST_KEPT_INDEX = 3;
const LAST_TOOL_INDEX = 14;
const INDEX_START = 0;
const INDEX_STEP = 1;
const LAST_RECORD_INDEX = RECENT_TOOL_COUNT - INDEX_STEP;
const INPUT_EXTRA_CHARACTERS = 500;
const EXPECTED_KEPT_RECORDS = 2;
const FIRST_TOOL = 0;
const SECOND_TOOL = 1;
const THIRD_TOOL = 2;
const FIRST_SEQ = 1;
const INITIAL_TOOL_INDEX = 0;
const OMITTED_BY_BUDGET = 1;
const MAX_COMMAND_LENGTH = 4_000;
const MAX_INPUT_LENGTH = 3_500;
const MAX_OUTPUT_LENGTH = 6_000;
const MAX_TOOL_HISTORY_LENGTH = 24_000;

const createAssistantMessage = (id: string, content: readonly SessionToolPart[]): SessionContextMessage => ({
    content,
    id,
    type: "assistant"
});

const createLargeTool = (id: string, commandCharacter: string, outputCharacter: string): SessionToolPart => ({
    id,
    name: "shell",
    state: {
        content: [
            {
                text: outputCharacter.repeat(MAX_OUTPUT_LENGTH),
                type: "text"
            }
        ],
        input: {
            command: commandCharacter.repeat(MAX_COMMAND_LENGTH)
        },
        status: "completed"
    },
    type: "tool"
});

describe("buildReviewEvidence tool count", () => {
    test("uses the newest twelve tool calls and counts earlier omitted calls", () => {
        const tools: SessionToolPart[] = [];

        for (let index = INDEX_START; index < TOTAL_TOOLS; index += INDEX_STEP) {
            tools.push(createCompletedTool(`call_${String(index)}`, `command-${String(index)}`, "output"));
        }

        const result = buildReviewEvidence(createInput([createAssistantMessage("m1", tools), createTargetMessage()]));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        const { records, omittedEarlierToolCount } = result.evidence.priorTools;

        expect(records).toHaveLength(RECENT_TOOL_COUNT);
        expect(records[FIRST_TOOL]?.command).toBe(`command-${String(FIRST_KEPT_INDEX)}`);
        expect(records[FIRST_TOOL]?.toolIndex).toBe(FIRST_KEPT_INDEX);
        expect(records[LAST_RECORD_INDEX]?.command).toBe(`command-${String(LAST_TOOL_INDEX)}`);
        expect(records[LAST_RECORD_INDEX]?.toolIndex).toBe(LAST_TOOL_INDEX);
        expect(omittedEarlierToolCount).toBe(OMITTED_TOOL_COUNT);
    });
});

describe("buildReviewEvidence command and output limits", () => {
    test("keeps the middle omitted marker and respects command and output limits", () => {
        const longCommand = `start ${"a".repeat(MAX_COMMAND_LENGTH)} end`;
        const longOutput = `out-${"b".repeat(MAX_OUTPUT_LENGTH)}-tail`;
        const message = createAssistantMessage("m1", [
            {
                id: "call_1",
                name: "shell",
                state: {
                    content: [
                        {
                            text: longOutput,
                            type: "text"
                        }
                    ],
                    input: {
                        command: longCommand,
                        workdir: "subdir"
                    },
                    status: "completed"
                },
                type: "tool"
            }
        ]);

        const result = buildReviewEvidence(createInput([message, createTargetMessage()]));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        const [record] = result.evidence.priorTools.records;

        if (typeof record === "undefined") throw new Error("expected prior tool record");

        expect(record.command?.length).toBeLessThanOrEqual(MAX_COMMAND_LENGTH);
        expect(record.command?.startsWith("start ")).toBe(true);
        expect(record.command?.endsWith(" end")).toBe(true);
        expect(record.command).toContain("[... omitted ");
        expect(record.input).toEqual({
            workdir: "subdir"
        });

        expect(record.output?.length).toBeLessThanOrEqual(MAX_OUTPUT_LENGTH);
        expect(record.output?.startsWith("out-")).toBe(true);
        expect(record.output?.endsWith("-tail")).toBe(true);
        expect(record.output).toContain("[... omitted ");
    });
});

describe("buildReviewEvidence input limits", () => {
    test("truncates large non-command input and keeps small input structured", () => {
        const largeInput = "x".repeat(MAX_INPUT_LENGTH + INPUT_EXTRA_CHARACTERS);
        const message = createAssistantMessage("m1", [
            {
                id: "call_1",
                name: "other_tool",
                state: {
                    content: [
                        {
                            text: "ok",
                            type: "text"
                        }
                    ],
                    input: {
                        payload: largeInput
                    },
                    status: "completed"
                },
                type: "tool"
            },
            {
                id: "call_2",
                name: "other_tool",
                state: {
                    input: {
                        small: "value"
                    },
                    status: "running"
                },
                type: "tool"
            }
        ]);

        const result = buildReviewEvidence(createInput([message, createTargetMessage()]));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        const [largeRecord, smallRecord] = result.evidence.priorTools.records;

        expect(typeof largeRecord?.input).toBe("string");
        expect(String(largeRecord?.input).length).toBeLessThanOrEqual(MAX_INPUT_LENGTH);
        expect(String(largeRecord?.input)).toContain("[... omitted ");
        expect(largeRecord?.command).toBeUndefined();
        expect(smallRecord?.input).toEqual({
            small: "value"
        });

        expect(largeRecord?.output).toBe("ok");
    });
});

describe("buildReviewEvidence total history limit", () => {
    test("omits the oldest records when the serialized tool history exceeds its total limit", () => {
        const message = createAssistantMessage("m1", [
            createLargeTool("call_0", "a", "b"),
            createLargeTool("call_1", "c", "d"),
            createLargeTool("call_2", "e", "f")
        ]);

        const result = buildReviewEvidence(createInput([message, createTargetMessage()]));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        const { records, omittedEarlierToolCount } = result.evidence.priorTools;

        expect(records).toHaveLength(EXPECTED_KEPT_RECORDS);
        expect(records[FIRST_TOOL]?.toolIndex).toBe(SECOND_TOOL);
        expect(records[SECOND_TOOL]?.toolIndex).toBe(THIRD_TOOL);
        expect(omittedEarlierToolCount).toBe(OMITTED_BY_BUDGET);
        expect(JSON.stringify(records).length).toBeLessThanOrEqual(MAX_TOOL_HISTORY_LENGTH);
    });
});

describe("buildReviewEvidence tool errors", () => {
    test("records error output and keeps tool call and result correspondence", () => {
        const message = createAssistantMessage("m1", [
            {
                id: "call_1",
                name: "shell",
                state: {
                    error: {
                        message: "command not found"
                    },
                    input: {
                        command: "missing-command"
                    },
                    status: "error"
                },
                type: "tool"
            }
        ]);

        const result = buildReviewEvidence(createInput([message, createTargetMessage()]));

        expect(result.ok).toBe(true);

        if (!result.ok) throw new Error("expected review evidence");

        expect(result.evidence.priorTools.records).toEqual([
            {
                command: "missing-command",
                output: "command not found",
                seq: FIRST_SEQ,
                status: "error",
                tool: "shell",
                toolIndex: INITIAL_TOOL_INDEX
            }
        ]);
    });
});
