import { type AutoApproveRuntime, registerAutoApprove } from "./auto-approve";
import { type BodyFixture, createBody } from "./jev-client-test-helpers";
import { type ReviewLog, createReviewLog } from "./review-log";
import type { SessionContextMessage, SessionToolPart } from "./review-context";
import { TEST_KEY, createJsonResponse } from "./fetch-test-helpers";
import type { Context } from "@opencode/plugin/promise/plugin";
import { createCompletedTool } from "./review-context-test-helpers";

interface TestPermissionEvent {
    action: string;
    effect: "allow" | "ask" | "deny";
    metadata?: Record<string, unknown> | undefined;
    message?: string | undefined;
    resources: readonly string[];
    sessionID: string;
    source?:
        | {
              id: string;
              messageID: string;
              type: "tool";
          }
        | undefined;
}

interface ReviewOverrides {
    aligned?: number;
    authorizationChoice?: string;
    materialUncertainty?: number;
    riskChoice?: string;
    riskLow?: number;
    riskMedium?: number;
}

interface SessionMessageOptions {
    command?: string;
    messageID?: string;
    toolCallID?: string;
    userText?: string;
}

interface ConcurrentMessages {
    command: string;
    messageID: string;
    messages: SessionContextMessage[];
    toolCallID: string;
}

type HookCallback = (event: TestPermissionEvent) => Promise<void> | void;

interface HarnessOptions {
    getSession?: (id: string) => Promise<{ id: string; parentID?: string; fork?: { sessionID: string } }>;
    context?: ((sessionID: string) => Promise<readonly SessionContextMessage[]>) | undefined;
    messages?: readonly SessionContextMessage[] | undefined;
    reviewLog?: ReviewLog | undefined;
    runtime?: Partial<AutoApproveRuntime> | undefined;
}

interface Harness {
    callback: () => HookCallback;
    isDisposed: () => boolean;
    register: () => Promise<{ dispose(): Promise<void> }>;
    requests: RequestInit[];
    reviewLog: ReviewLog;
}

const DEFAULT_USER_TEXT = "Delete the temporary file";
const DEFAULT_REASON = "Remove the temporary file.";
const COMMAND = "del temp.txt";
const DEFAULT_TARGET_MESSAGE_ID = "m_target";
const DEFAULT_TARGET_TOOL_CALL_ID = "call_target";
const DEFAULT_SHELL =
    process.platform === "win32" ? "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" : "/bin/sh";

const WORKSPACE = process.platform === "win32" ? "C:\\workspace" : "/workspace";

const createReviewBody = (overrides: ReviewOverrides = {}): BodyFixture => {
    const body = createBody();

    if (typeof overrides.riskChoice !== "undefined") {
        body.answers.risk.choice = overrides.riskChoice;
    }

    if (typeof overrides.riskLow !== "undefined") {
        body.answers.risk.probabilities.low = overrides.riskLow;
    }

    if (typeof overrides.riskMedium !== "undefined") {
        body.answers.risk.probabilities.medium = overrides.riskMedium;
    }

    if (typeof overrides.authorizationChoice !== "undefined") {
        body.answers.authorization.choice = overrides.authorizationChoice;
    }

    if (typeof overrides.aligned !== "undefined") {
        body.answers.authorization.probabilities.aligned = overrides.aligned;
    }

    if (typeof overrides.materialUncertainty !== "undefined") {
        body.answers.material_uncertainty.noul = overrides.materialUncertainty;
    }

    return body;
};

const createUnsandboxedTool = (command: string, id: string): SessionToolPart => ({
    id,
    name: "shell_unsandboxed",
    state: {
        input: {
            command,
            reason: DEFAULT_REASON
        },
        status: "running"
    },
    type: "tool"
});

const createSessionMessages = (options: SessionMessageOptions = {}): SessionContextMessage[] => {
    const userText = options.userText ?? DEFAULT_USER_TEXT;
    const command = options.command ?? COMMAND;
    const messageID = options.messageID ?? DEFAULT_TARGET_MESSAGE_ID;
    const toolCallID = options.toolCallID ?? DEFAULT_TARGET_TOOL_CALL_ID;

    return [
        {
            id: "m1",
            text: userText,
            type: "user"
        },
        {
            content: [createCompletedTool("call_1", "dir", "file.txt")],
            id: "m2",
            type: "assistant"
        },
        {
            content: [createUnsandboxedTool(command, toolCallID)],
            id: messageID,
            type: "assistant"
        }
    ];
};

const createConcurrentMessages = (label: string): ConcurrentMessages => {
    const upper = label.toUpperCase();
    const command = `echo ${upper}`;
    const messageID = `${DEFAULT_TARGET_MESSAGE_ID}_${label}`;
    const toolCallID = `${DEFAULT_TARGET_TOOL_CALL_ID}_${label}`;

    return {
        command,
        messageID,
        messages: createSessionMessages({
            command,
            messageID,
            toolCallID,
            userText: `Session ${upper} instruction`
        }),
        toolCallID
    };
};

const createEvent = (overrides: Partial<TestPermissionEvent> = {}): TestPermissionEvent => ({
    action: "shell_unsandboxed",
    effect: "ask",
    metadata: {
        command: COMMAND,
        reason: DEFAULT_REASON,
        shell: DEFAULT_SHELL,
        workdir: WORKSPACE,
        workspace: WORKSPACE
    },
    resources: [COMMAND],
    sessionID: "ses_1",
    source: {
        id: DEFAULT_TARGET_TOOL_CALL_ID,
        messageID: DEFAULT_TARGET_MESSAGE_ID,
        type: "tool"
    },
    ...overrides
});

const createHarness = (options: HarnessOptions = {}): Harness => {
    let observedCallback: HookCallback | null = null;
    let disposed = false;
    const requests: RequestInit[] = [];
    const reviewLog = options.reviewLog ?? createReviewLog();
    const context =
        options.context ??
        ((): Promise<readonly SessionContextMessage[]> => Promise.resolve(options.messages ?? createSessionMessages()));

    const baseFetch =
        options.runtime?.fetchImpl ??
        ((): Promise<Response> => Promise.resolve(createJsonResponse(createReviewBody())));

    const runtime: AutoApproveRuntime = {
        apiKey: TEST_KEY,
        ...options.runtime,
        fetchImpl: (input, init) => {
            if (typeof init !== "undefined") {
                requests.push(init);
            }

            return baseFetch(input, init);
        },
        reviewLog
    };

    const ctx = {
        permission: {
            hook: (name: string, callback: HookCallback): Promise<{ dispose(): Promise<void> }> => {
                if (name !== "evaluate") throw new Error(`unexpected hook: ${name}`);

                observedCallback = callback;

                return Promise.resolve({
                    dispose: (): Promise<void> => {
                        disposed = true;

                        return Promise.resolve();
                    }
                });
            }
        },
        session: {
            context: ({ sessionID }: { sessionID: string }): Promise<readonly SessionContextMessage[]> =>
                context(sessionID),
            get: ({ sessionID }: { sessionID: string }) =>
                options.getSession?.(sessionID) ?? Promise.resolve({ id: sessionID })
        }
    } as unknown as Context;

    return {
        callback: (): HookCallback => {
            if (observedCallback === null) throw new Error("hook callback was not registered");

            return observedCallback;
        },
        isDisposed: () => disposed,
        register: () => registerAutoApprove(ctx, runtime),
        requests,
        reviewLog
    };
};

export {
    DEFAULT_REASON,
    DEFAULT_SHELL,
    WORKSPACE,
    createConcurrentMessages,
    createEvent,
    createHarness,
    createReviewBody,
    createSessionMessages,
    type ConcurrentMessages,
    type Harness,
    type HarnessOptions,
    type TestPermissionEvent
};
