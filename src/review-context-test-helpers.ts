import type { BuildReviewEvidenceInput, SessionContextMessage, SessionToolPart } from "./review-context";

const WORKSPACE = "C:\\workspace";
const COMMAND = "del temp.txt";
const TARGET_REASON = "Remove the temporary file.";
const TARGET_MESSAGE_ID = "m_target";
const TARGET_TOOL_CALL_ID = "call_target";

const createInput = (messages: readonly SessionContextMessage[]): BuildReviewEvidenceInput => ({
    command: COMMAND,
    cwd: WORKSPACE,
    home: "C:\\Users\\tester",
    messages,
    os: "Windows_NT 10.0.26100",
    shell: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    target: {
        messageID: TARGET_MESSAGE_ID,
        toolCallID: TARGET_TOOL_CALL_ID
    },
    workspace: WORKSPACE
});

const createUserMessage = (id: string, text: string): SessionContextMessage => ({
    id,
    text,
    type: "user"
});

const createTargetTool = (): SessionToolPart => ({
    id: TARGET_TOOL_CALL_ID,
    name: "shell_unsandboxed",
    state: {
        input: {
            command: COMMAND,
            reason: TARGET_REASON
        },
        status: "running"
    },
    type: "tool"
});

const createTargetMessage = (content?: readonly SessionToolPart[]): SessionContextMessage => ({
    content: content ?? [createTargetTool()],
    id: TARGET_MESSAGE_ID,
    type: "assistant"
});

const createCompletedTool = (id: string, command: string, output: string): SessionToolPart => ({
    id,
    name: "shell",
    state: {
        content: [
            {
                text: output,
                type: "text"
            }
        ],
        input: {
            command
        },
        status: "completed"
    },
    type: "tool"
});

const createRunningTool = (id: string, command: string): SessionToolPart => ({
    id,
    name: "shell",
    state: {
        input: {
            command
        },
        status: "running"
    },
    type: "tool"
});

export {
    COMMAND,
    TARGET_MESSAGE_ID,
    TARGET_REASON,
    createCompletedTool,
    createInput,
    createRunningTool,
    createTargetMessage,
    createTargetTool,
    createUserMessage
};
