import {
    type SandboxPathPolicy,
    hasAllowedPathWithin,
    isPathAllowed,
    isPathDenied,
    isPathWriteProtected,
    resolveRealPath
} from "./path-policy";
import { hasMultipleHardLinks, isAlwaysBlockedPath, isProtectedConfigPath } from "./sensitive-paths";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import type { SandboxOptions } from "./options";
import fs from "node:fs";
import path from "node:path";

type ResourceAction = "edit" | "external_directory" | "read";
type PathAccess = "read" | "write";

interface ResourceCheck {
    action: ResourceAction;
    policy: SandboxPathPolicy;
    resource: string;
    workspace: string;
}

interface Denial {
    action: ResourceAction;
    hard: boolean;
    message?: string;
    target: string;
}

interface TargetPair {
    absoluteWorkspace: string;
    realWorkspace: string;
    requested: string;
    resolved: string;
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

const multiLinkDeniedMessage = (target: string): string =>
    `Blocked by sandbox: ${target} can be reached through additional hard links that path-based rules cannot cover.`;

const isMultiLinkFile = (target: string): boolean => {
    const stats = fs.statSync(target, { throwIfNoEntry: false });

    return typeof stats !== "undefined" && hasMultipleHardLinks(stats);
};

const approvalMessage = (action: ResourceAction, target: string): string =>
    `Sandbox approval required: ${denialReason(action, target)}`;

const isEnvironmentPrefixed = (value: string): boolean => ENVIRONMENT_PREFIX.test(value);

const createDenial = (action: ResourceAction, hard: boolean, target: string): Denial => ({
    action,
    hard,
    target
});

const multiLinkDenial = (action: ResourceAction, target: string): Denial => ({
    action,
    hard: true,
    message: multiLinkDeniedMessage(target),
    target
});

const createTargetPair = (workspace: string, target: string): TargetPair => {
    const absoluteWorkspace = path.resolve(workspace);
    const realWorkspace = resolveRealPath(absoluteWorkspace);
    const requested = path.resolve(absoluteWorkspace, target);
    const resolved = resolveRealPath(requested);

    return {
        absoluteWorkspace,
        realWorkspace,
        requested,
        resolved
    };
};

const matchesBlockedPath = (target: TargetPair): boolean =>
    isAlwaysBlockedPath(target.requested, target.absoluteWorkspace) ||
    isAlwaysBlockedPath(target.resolved, target.realWorkspace);

const matchesProtectedConfigWrite = (access: PathAccess, target: TargetPair): boolean =>
    access === "write" &&
    (isProtectedConfigPath(target.requested, target.absoluteWorkspace) ||
        isProtectedConfigPath(target.resolved, target.realWorkspace));

const deniedExternalDirectory = (check: ResourceCheck): Denial | null => {
    const { action, policy, resource, workspace } = check;

    if (resource === UNKNOWN_SHELL_BOUNDARY) return null;

    const directory = resolveExternalDirectoryTarget(resource);

    if (directory === null) return createDenial(action, true, resource);

    const target = createTargetPair(workspace, directory);
    const blocked = matchesBlockedPath(target);

    if (blocked || isPathDenied(policy, target.resolved)) return createDenial(action, true, target.resolved);

    const allowed = isPathAllowed(policy, target.resolved, "read") || hasAllowedPathWithin(policy, target.resolved);

    return allowed ? null : createDenial(action, false, target.resolved);
};

const deniedFileResource = (check: ResourceCheck): Denial | null => {
    const { action, policy, resource, workspace } = check;
    const target = createTargetPair(workspace, resource);
    const access: PathAccess = action === "edit" ? "write" : "read";

    if (matchesBlockedPath(target)) return createDenial(action, true, target.resolved);
    if (matchesProtectedConfigWrite(access, target)) return createDenial(action, true, target.resolved);

    if (isMultiLinkFile(target.resolved)) return multiLinkDenial(action, target.resolved);

    if (isPathAllowed(policy, target.resolved, access)) return null;

    const hard =
        isPathDenied(policy, target.resolved) || (access === "write" && isPathWriteProtected(policy, target.resolved));

    return createDenial(action, hard, target.resolved);
};

const deniedResource = (check: ResourceCheck): Denial | null => {
    const { action, resource } = check;

    if (isSkillUri(resource)) return null;
    if (isEnvironmentPrefixed(resource)) return createDenial(action, true, resource);
    if (action === "external_directory") return deniedExternalDirectory(check);

    return deniedFileResource(check);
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
            event.message = denial.message ?? deniedMessage(denial.action, denial.target);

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
