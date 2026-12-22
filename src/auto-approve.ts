import { type Answers, type JevFetch, type JevReviewResult, requestJevReview } from "./jev-client";
import { type BuildReviewEvidenceInput, buildReviewEvidence } from "./review-context";
import type { ContextErrorDetail, ReviewLog } from "./review-log";
import { type Decision, decide } from "./review-decision";
import { JEV_TIMEOUT_MS, TRUSTED_POLICY } from "./jev-policy";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import os from "node:os";
import path from "node:path";

interface AutoApproveRuntime {
    apiKey?: string;
    fetchImpl?: JevFetch;
    onEscalate?: "ask" | "deny";
    reviewLog: ReviewLog;
    timeoutMs?: number;
}

type ReviewRuntime = Required<Pick<AutoApproveRuntime, "apiKey" | "fetchImpl" | "timeoutMs">> & {
    hostEnvironment: { home: string; os: string };
};

interface ActionDetails {
    command: string;
    shell: string;
    workdir: string;
    workspace: string;
}

const SHELL_UNSANDBOXED_ACTION = "shell_unsandboxed";
const SINGLE_RESOURCE_COUNT = 1;
const ESCALATION_DENIAL_MESSAGE =
    "The command was rejected by an automated review because its safety and authorization could not be confirmed.";

const readPermissionActionDetails = (metadata: Record<string, unknown> | undefined): ActionDetails | null => {
    if (typeof metadata === "undefined") return null;

    const { command, shell, workdir, workspace } = metadata;

    if (typeof command !== "string") return null;
    if (typeof shell !== "string" || shell === "") return null;
    if (typeof workdir !== "string" || !path.isAbsolute(workdir)) return null;
    if (typeof workspace !== "string" || !path.isAbsolute(workspace)) return null;

    return {
        command,
        shell,
        workdir,
        workspace
    };
};

const contextFailure = (detail: ContextErrorDetail): JevReviewResult => ({
    failure: {
        detail,
        reason: "context_error"
    },
    ok: false
});

const loadReviewMessages = async (
    context: Context,
    sessionID: string,
    ancestorID = sessionID
): Promise<Pick<BuildReviewEvidenceInput, "messages" | "rootMessages"> | null> => {
    const session = await context.session.get({ sessionID: ancestorID });

    if (session.fork || session.revert) return null;
    if (session.parentID) return loadReviewMessages(context, sessionID, session.parentID);

    const messages = await context.session.context({ sessionID });

    if (ancestorID === sessionID) return { messages };

    const rootMessages = await context.session.context({ sessionID: ancestorID });

    return {
        messages,
        rootMessages
    };
};

const runReview = async (
    context: Context,
    dependencies: ReviewRuntime,
    request: { details: ActionDetails; sessionID: string; source: NonNullable<PermissionEvaluation["source"]> }
): Promise<JevReviewResult> => {
    const { details, sessionID, source } = request;
    const history = await loadReviewMessages(context, sessionID).then(
        (value) => value,
        () => "unavailable" as const
    );

    if (history === "unavailable") return contextFailure("unavailable");

    try {
        if (history === null) return contextFailure("invalid_context");

        const built = buildReviewEvidence({
            command: details.command,
            cwd: details.workdir,
            home: dependencies.hostEnvironment.home,
            ...history,
            os: dependencies.hostEnvironment.os,
            shell: details.shell,
            target: {
                messageID: source.messageID,
                toolCallID: source.id
            },
            workspace: details.workspace
        });

        if (!built.ok) return contextFailure(built.reason);
        if (!built.evidence.humanMessages.some(({ text }) => text.trim())) return contextFailure("invalid_context");

        return await requestJevReview(
            {
                evidence: built.evidence,
                trustedPolicy: TRUSTED_POLICY
            },
            {
                apiKey: dependencies.apiKey,
                fetchImpl: dependencies.fetchImpl,
                timeoutMs: dependencies.timeoutMs
            }
        );
    } catch {
        return contextFailure("invalid_context");
    }
};

const buildDenialMessage = (answers: Answers): string => {
    const reasons: string[] = [];

    if (answers.risk.choice === "critical") {
        reasons.push("its risk was assessed as critical");
    }

    if (answers.authorization.choice === "conflict") {
        reasons.push("it conflicts with the user's instructions");
    }

    return `The command was rejected by an automated review because ${reasons.join(" and ")}.`;
};

const applyDecision = (event: PermissionEvaluation, answers: Answers, decision: Decision): void => {
    if (decision === "allow") {
        event.effect = "allow";
    } else if (decision === "deny") {
        event.effect = "deny";
        event.message = buildDenialMessage(answers);
    }
};

const denyEscalation = (event: PermissionEvaluation): void => {
    event.effect = "deny";
    event.message = ESCALATION_DENIAL_MESSAGE;
};

const registerAutoApprove = async (
    ctx: Context,
    runtime: AutoApproveRuntime
): Promise<{ dispose(): Promise<void> }> => {
    const apiKey = runtime.apiKey ?? process.env["TYPESAFE_API_KEY"] ?? "";
    const fetchImpl = runtime.fetchImpl ?? fetch;
    const { reviewLog } = runtime;
    const onEscalate = runtime.onEscalate ?? "ask";
    const timeoutMs = runtime.timeoutMs ?? JEV_TIMEOUT_MS;
    const hostEnvironment = {
        home: os.homedir(),
        os: `${os.type()} ${os.release()}`
    } as const;

    const dependencies: ReviewRuntime = {
        apiKey,
        fetchImpl,
        hostEnvironment,
        timeoutMs
    };

    const evaluate = async (event: PermissionEvaluation): Promise<void> => {
        if (event.action !== SHELL_UNSANDBOXED_ACTION) return;
        if (event.effect !== "ask") return;
        if (apiKey === "") return;

        const details = readPermissionActionDetails(event.metadata);

        if (details === null) return;
        if (event.resources.length !== SINGLE_RESOURCE_COUNT || event.resources[0] !== details.command) return;

        const { source } = event;

        if (typeof source === "undefined") return;

        const review = await runReview(ctx, dependencies, {
            details,
            sessionID: event.sessionID,
            source
        });

        if (!review.ok) {
            reviewLog.record(event.sessionID, source.id, {
                failure: review.failure,
                ok: false
            });

            if (onEscalate === "deny") {
                denyEscalation(event);
            }

            return;
        }

        const decision = decide(review.answers);

        reviewLog.record(event.sessionID, source.id, {
            decision,
            ok: true,
            response: review.response
        });

        if (decision === "escalate" && onEscalate === "deny") {
            denyEscalation(event);
        } else {
            applyDecision(event, review.answers, decision);
        }
    };

    return ctx.permission.hook("evaluate", evaluate);
};

export { registerAutoApprove, type AutoApproveRuntime };
