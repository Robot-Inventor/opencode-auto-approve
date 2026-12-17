import {
    type ConcurrentMessages,
    DEFAULT_SHELL,
    type TestPermissionEvent,
    WORKSPACE,
    createConcurrentMessages,
    createEvent,
    createHarness,
    createReviewBody
} from "./auto-approve-test-helpers";
import { createJsonResponse, isRecord, parseRequestBody } from "./fetch-test-helpers";
import { describe, expect, test } from "vitest";

const BOTH_REQUESTS = 2;
const FIRST_SEQ = 1;

interface EvidenceEntry {
    command: string;
    evidence: Record<string, unknown>;
}

const createConcurrentEvent = (sessionID: string, concurrent: ConcurrentMessages): TestPermissionEvent =>
    createEvent({
        metadata: {
            command: concurrent.command,
            shell: DEFAULT_SHELL,
            workdir: WORKSPACE,
            workspace: WORKSPACE
        },
        resources: [concurrent.command],
        sessionID,
        source: {
            id: concurrent.toolCallID,
            messageID: concurrent.messageID,
            type: "tool"
        }
    });

const extractEvidenceEntry = (request: RequestInit): EvidenceEntry | null => {
    const body = parseRequestBody(request);
    const { state } = body;

    if (!isRecord(state)) return null;

    const { evidence } = state;

    if (!isRecord(evidence)) return null;

    const { pendingAction } = evidence;

    if (!isRecord(pendingAction)) return null;

    const { command } = pendingAction;

    if (typeof command !== "string") return null;

    return {
        command,
        evidence
    };
};

const createEvidenceLookup = (requests: readonly RequestInit[]): ((command: string) => Record<string, unknown>) => {
    const evidenceByCommand = new Map<string, Record<string, unknown>>();

    for (const request of requests) {
        const entry = extractEvidenceEntry(request);

        if (entry !== null) {
            evidenceByCommand.set(entry.command, entry.evidence);
        }
    }

    return (command: string): Record<string, unknown> => {
        const evidence = evidenceByCommand.get(command);

        if (typeof evidence === "undefined") throw new Error(`missing evidence for ${command}`);

        return evidence;
    };
};

describe("auto-approve concurrency", () => {
    test("keeps concurrent permission requests isolated by session", async () => {
        const messagesA = createConcurrentMessages("a");
        const messagesB = createConcurrentMessages("b");
        const requests: RequestInit[] = [];
        const bothRequestsStarted = Promise.withResolvers<null>();
        const responseGate = Promise.withResolvers<null>();
        const harness = createHarness({
            context: (sessionID) => {
                if (sessionID === "ses_a") return Promise.resolve(messagesA.messages);

                return Promise.resolve(messagesB.messages);
            },
            runtime: {
                fetchImpl: async (_input, init) => {
                    if (typeof init !== "undefined") {
                        requests.push(init);
                    }

                    if (requests.length === BOTH_REQUESTS) {
                        bothRequestsStarted.resolve(null);
                    }

                    await responseGate.promise;

                    return createJsonResponse(createReviewBody());
                }
            }
        });

        await harness.register();

        const eventA = createConcurrentEvent("ses_a", messagesA);
        const eventB = createConcurrentEvent("ses_b", messagesB);
        const first = harness.callback()(eventA);
        const second = harness.callback()(eventB);

        await bothRequestsStarted.promise;
        responseGate.resolve(null);
        await Promise.all([first, second]);

        const evidenceFor = createEvidenceLookup(requests);

        expect(eventA.effect).toBe("allow");
        expect(eventB.effect).toBe("allow");
        expect(requests).toHaveLength(BOTH_REQUESTS);
        expect(evidenceFor(messagesA.command)["humanMessages"]).toEqual([
            {
                seq: FIRST_SEQ,
                text: "Session A instruction"
            }
        ]);

        expect(evidenceFor(messagesB.command)["humanMessages"]).toEqual([
            {
                seq: FIRST_SEQ,
                text: "Session B instruction"
            }
        ]);
    });
});
