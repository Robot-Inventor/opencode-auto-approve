import {
    type SandboxPathPolicy,
    hasAllowedPathWithin,
    isPathAllowed,
    isPathDenied,
    isPathWriteProtected,
    resolveRealPath
} from "./path-policy.js";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import type { SandboxOptions } from "./options.js";
import path from "node:path";

type ResourceAction = "edit" | "external_directory" | "read";

interface ResourceCheck {
    action: ResourceAction;
    policy: SandboxPathPolicy;
    resource: string;
    workspace: string;
}

interface Denial {
    action: ResourceAction;
    hard: boolean;
    target: string;
}

interface DecisionContext {
    directory: string;
    onUnpermittedPath: SandboxOptions["onUnpermittedPath"];
    policy: SandboxPathPolicy;
}

const TRAILING_WILDCARD = /[\\/]\*$/u;
const TRAILING_SEPARATORS = /[\\/]+$/u;
const WINDOWS_DRIVE_ROOT = /^[A-Za-z]:$/u;
const ENVIRONMENT_PREFIX = /^[A-Za-z][A-Za-z0-9._-]+:/u;
const WILDCARD = /[*?]/u;
const WINDOWS_ROOT_SUFFIX = "\\";
const CD_TOOL = "cd";
const UNKNOWN_SHELL_BOUNDARY = "*";
const CD_BLOCKED_MESSAGE = "Blocked by sandbox: changing the working directory is not allowed.";
const VERIFICATION_FAILED_MESSAGE = "Blocked by sandbox: unable to verify the requested path.";

const isResourceAction = (action: string): action is ResourceAction =>
    action === "read" || action === "edit" || action === "external_directory";

const isSkillUri = (resource: string): boolean => resource.startsWith("skill://");

const resolveExternalDirectoryTarget = (resource: string): string | null => {
    const withoutStar = resource.replace(TRAILING_WILDCARD, "");

    if (WILDCARD.test(withoutStar)) return null;

    const trimmed = withoutStar.replace(TRAILING_SEPARATORS, "");

    if (WINDOWS_DRIVE_ROOT.test(trimmed)) return `${trimmed}${WINDOWS_ROOT_SUFFIX}`;

    return trimmed === "" ? resource : trimmed;
};

const denialReason = (action: ResourceAction, target: string): string => {
    if (action === "edit") return `write access to ${target} is outside the allowed sandbox paths.`;
    if (action === "read") return `read access to ${target} is outside the allowed sandbox paths.`;

    return `access to ${target} is outside the allowed sandbox paths.`;
};

const deniedMessage = (action: ResourceAction, target: string): string =>
    `Blocked by sandbox: ${denialReason(action, target)}`;

const approvalMessage = (action: ResourceAction, target: string): string =>
    `Sandbox approval required: ${denialReason(action, target)}`;

const isEnvironmentPrefixed = (value: string): boolean => ENVIRONMENT_PREFIX.test(value);

const createDenial = (action: ResourceAction, hard: boolean, target: string): Denial => ({
    action,
    hard,
    target
});

const deniedResource = ({ action, policy, resource, workspace }: ResourceCheck): Denial | null => {
    if (isSkillUri(resource)) return null;
    if (isEnvironmentPrefixed(resource)) return createDenial(action, true, resource);

    if (action === "external_directory") {
        if (resource === UNKNOWN_SHELL_BOUNDARY) return null;

        const directory = resolveExternalDirectoryTarget(resource);

        if (directory === null) return createDenial(action, true, resource);

        const resolved = resolveRealPath(path.resolve(workspace, directory));

        if (isPathDenied(policy, resolved)) return createDenial(action, true, resolved);

        const allowed = isPathAllowed(policy, resolved, "read") || hasAllowedPathWithin(policy, resolved);

        return allowed ? null : createDenial(action, false, resolved);
    }

    const resolved = resolveRealPath(path.resolve(workspace, resource));
    const access = action === "edit" ? "write" : "read";

    if (isPathAllowed(policy, resolved, access)) return null;

    const hard = isPathDenied(policy, resolved) || (access === "write" && isPathWriteProtected(policy, resolved));

    return createDenial(action, hard, resolved);
};

const deniedEvent = (workspace: string, policy: SandboxPathPolicy, event: PermissionEvaluation): Denial | null => {
    if (!isResourceAction(event.action)) return null;

    let firstDenial: Denial | null = null;

    for (const resource of event.resources) {
        const denial = deniedResource({
            action: event.action,
            policy,
            resource,
            workspace
        });

        if (denial?.hard) {
            return denial;
        }

        if (denial !== null) {
            firstDenial ??= denial;
        }
    }

    return firstDenial;
};

const applyDecision = (event: PermissionEvaluation, context: DecisionContext): void => {
    const { directory, onUnpermittedPath, policy } = context;

    try {
        const denial = deniedEvent(directory, policy, event);

        if (denial === null) return;

        const effect = denial.hard ? "deny" : onUnpermittedPath;

        if (effect === "allow") return;

        if (effect === "deny") {
            event.effect = "deny";
            event.message = deniedMessage(denial.action, denial.target);

            return;
        }

        if (event.effect === "deny") return;

        event.effect = "ask";
        event.message = approvalMessage(denial.action, denial.target);
    } catch {
        event.effect = "deny";
        event.message = VERIFICATION_FAILED_MESSAGE;
    }
};

const registerFileAccessGuard = async (
    ctx: Context,
    policy: SandboxPathPolicy,
    onUnpermittedPath: SandboxOptions["onUnpermittedPath"]
): Promise<{ dispose(): Promise<void> }> => {
    const cdRegistration = await ctx.tool.hook("execute.before", (event) => {
        if (event.tool === CD_TOOL) throw new Error(CD_BLOCKED_MESSAGE);
    });

    try {
        const permissionRegistration = await ctx.permission.hook("evaluate", (event) => {
            if (!isResourceAction(event.action)) return;

            return ctx.session.get({ sessionID: event.sessionID }).then(
                (session) => {
                    const { directory } = session.location;

                    if (!path.isAbsolute(directory)) {
                        event.effect = "deny";
                        event.message = VERIFICATION_FAILED_MESSAGE;

                        return;
                    }

                    applyDecision(event, {
                        directory,
                        onUnpermittedPath,
                        policy
                    });
                },
                () => {
                    event.effect = "deny";
                    event.message = VERIFICATION_FAILED_MESSAGE;
                }
            );
        });

        return {
            dispose: async (): Promise<void> => {
                try {
                    await permissionRegistration.dispose();
                } finally {
                    await cdRegistration.dispose();
                }
            }
        };
    } catch (error) {
        await cdRegistration.dispose();

        throw error;
    }
};

export { registerFileAccessGuard };
