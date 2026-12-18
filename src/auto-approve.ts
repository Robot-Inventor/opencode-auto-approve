import { type Answers, type Decision, decide } from "./review-decision";
import type { ContextErrorDetail, ReviewLog } from "./review-log";
import { JEV_TIMEOUT_MS, TRUSTED_POLICY } from "./jev-policy";
import { type JevFetch, type JevReviewResult, requestJevReview } from "./jev-client";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import { buildReviewEvidence } from "./review-context";
import os from "node:os";
import path from "node:path";

interface AutoApproveRuntime {
    apiKey?: string;
    fetchImpl?: JevFetch;
    onEscalate?: "ask" | "deny";
    reviewLog: ReviewLog;
    timeoutMs?: number;
}

interface PermissionActionDetails {
    command: string;
    shell: string;
    workdir: string;
    workspace: string;
}

interface AutoApproveDependencies {
    apiKey: string;
    fetchImpl: JevFetch;
    timeoutMs: number;
    hostEnvironment: {
        home: string;
        os: string;
    };
}

interface RunReviewInput {
    context: Context;
    dependencies: AutoApproveDependencies;
    details: PermissionActionDetails;
    sessionID: string;
    source: NonNullable<PermissionEvaluation["source"]>;
}

const SHELL_UNSANDBOXED_ACTION = "shell_unsandboxed";
const SINGLE_RESOURCE_COUNT = 1;

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value !== "";

const isAbsolutePath = (value: unknown): value is string => isNonEmptyString(value) && path.isAbsolute(value);

const readPermissionActionDetails = (metadata: Record<string, unknown> | undefined): PermissionActionDetails | null => {
    if (typeof metadata === "undefined") return null;

    const { command, shell, workdir, workspace } = metadata;

    if (typeof command !== "string") return null;
    if (!isNonEmptyString(shell)) return null;
    if (!isAbsolutePath(workdir) || !isAbsolutePath(workspace)) return null;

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

const runReview = ({ context, dependencies, details, sessionID, source }: RunReviewInput): Promise<JevReviewResult> =>
    context.session
        .context({ sessionID })
        .then(
            (messages) => {
                const built = buildReviewEvidence({
                    command: details.command,
                    cwd: details.workdir,
                    home: dependencies.hostEnvironment.home,
                    messages,
                    os: dependencies.hostEnvironment.os,
                    shell: details.shell,
                    target: {
                        messageID: source.messageID,
                        toolCallID: source.id
                    },
                    workspace: details.workspace
                });

                if (!built.ok) return contextFailure(built.reason);

                return requestJevReview(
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
            },
            () => contextFailure("unavailable")
        )
        .catch(() => contextFailure("invalid_context"));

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

const ESCALATION_DENIAL_MESSAGE =
    "The command was rejected by an automated review because its safety and authorization could not be confirmed.";

const applyDecision = (event: PermissionEvaluation, answers: Answers, decision: Decision): void => {
    if (decision === "allow") {
        event.effect = "allow";
    } else if (decision === "deny") {
        event.effect = "deny";
        event.message = buildDenialMessage(answers);
    }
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

    const dependencies: AutoApproveDependencies = {
        apiKey,
        fetchImpl,
        hostEnvironment,
        timeoutMs
    };

    const evaluate = (event: PermissionEvaluation): Promise<void> | void => {
        if (event.action !== SHELL_UNSANDBOXED_ACTION) return;
        if (event.effect !== "ask") return;
        if (apiKey === "") return;

        const details = readPermissionActionDetails(event.metadata);

        if (details === null) return;
        if (event.resources.length !== SINGLE_RESOURCE_COUNT || event.resources[0] !== details.command) return;

        const { source } = event;

        if (typeof source === "undefined") return;

        return runReview({
            context: ctx,
            dependencies,
            details,
            sessionID: event.sessionID,
            source
        })
            .then((review) => {
                if (review.ok) {
                    const decision = decide(review.answers);

                    reviewLog.record(event.sessionID, source.id, {
                        decision,
                        ok: true,
                        response: review.response
                    });

                    if (decision === "escalate" && onEscalate === "deny") {
                        event.effect = "deny";
                        event.message = ESCALATION_DENIAL_MESSAGE;
                    } else {
                        applyDecision(event, review.answers, decision);
                    }

                    return;
                }

                reviewLog.record(event.sessionID, source.id, {
                    failure: review.failure,
                    ok: false
                });
            })
            .catch(() => Promise.resolve());
    };

    return ctx.permission.hook("evaluate", evaluate);
};

export { registerAutoApprove, type AutoApproveRuntime };
