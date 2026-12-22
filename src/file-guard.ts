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

interface Denial {
    action: ResourceAction;
    hard: boolean;
    message?: string;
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
const CD_BLOCKED_MESSAGE = "Blocked by sandbox: changing the working directory is not allowed.";
const VERIFICATION_FAILED_MESSAGE = "Blocked by sandbox: unable to verify the requested path.";

const isResourceAction = (action: string): action is ResourceAction =>
    action === "read" || action === "edit" || action === "external_directory";

const resolveExternalDirectoryTarget = (resource: string): string | null => {
    const withoutStar = resource.replace(TRAILING_WILDCARD, "");

    if (WILDCARD.test(withoutStar)) return null;

    const trimmed = withoutStar.replace(TRAILING_SEPARATORS, "");

    if (WINDOWS_DRIVE_ROOT.test(trimmed)) return `${trimmed}\\`;

    return trimmed === "" ? resource : trimmed;
};

const denialReason = (action: ResourceAction, target: string): string => {
    if (action === "edit") return `write access to ${target} is outside the allowed sandbox paths.`;
    if (action === "read") return `read access to ${target} is outside the allowed sandbox paths.`;

    return `access to ${target} is outside the allowed sandbox paths.`;
};

const createDenial = (action: ResourceAction, hard: boolean, target: string): Denial => ({
    action,
    hard,
    target
});

const createTargetPair = (workspace: string, target: string): [string, string, string, string] => {
    const absoluteWorkspace = path.resolve(workspace);
    const requested = path.resolve(absoluteWorkspace, target);

    return [absoluteWorkspace, resolveRealPath(absoluteWorkspace), requested, resolveRealPath(requested)];
};

const deniedExternalDirectory = (action: ResourceAction, resource: string, context: DecisionContext): Denial | null => {
    if (resource === "*") return null;

    const directory = resolveExternalDirectoryTarget(resource);

    if (directory === null) return createDenial(action, true, resource);

    const [absoluteWorkspace, realWorkspace, requested, resolved] = createTargetPair(context.directory, directory);
    const blocked = isAlwaysBlockedPath(requested, absoluteWorkspace) || isAlwaysBlockedPath(resolved, realWorkspace);

    if (blocked || isPathDenied(context.policy, resolved)) return createDenial(action, true, resolved);

    const allowed = isPathAllowed(context.policy, resolved, "read") || hasAllowedPathWithin(context.policy, resolved);

    return allowed ? null : createDenial(action, false, resolved);
};

const deniedFileResource = (action: ResourceAction, resource: string, context: DecisionContext): Denial | null => {
    const [absoluteWorkspace, realWorkspace, requested, resolved] = createTargetPair(context.directory, resource);
    const access: PathAccess = action === "edit" ? "write" : "read";
    const blocked = isAlwaysBlockedPath(requested, absoluteWorkspace) || isAlwaysBlockedPath(resolved, realWorkspace);
    const protectedWrite =
        access === "write" &&
        (isProtectedConfigPath(requested, absoluteWorkspace) || isProtectedConfigPath(resolved, realWorkspace));

    if (blocked || protectedWrite) return createDenial(action, true, resolved);

    const stats = fs.statSync(resolved, { throwIfNoEntry: false });

    if (typeof stats !== "undefined" && hasMultipleHardLinks(stats)) {
        return {
            action,
            hard: true,
            message: `Blocked by sandbox: ${resolved} can be reached through additional hard links that path-based rules cannot cover.`,
            target: resolved
        };
    }

    if (isPathAllowed(context.policy, resolved, access)) return null;

    const hard =
        isPathDenied(context.policy, resolved) ||
        (access === "write" && isPathWriteProtected(context.policy, resolved));

    return createDenial(action, hard, resolved);
};

const deniedResource = (action: ResourceAction, resource: string, context: DecisionContext): Denial | null => {
    if (resource.startsWith("skill://")) return null;
    if (ENVIRONMENT_PREFIX.test(resource)) return createDenial(action, true, resource);
    if (action === "external_directory") return deniedExternalDirectory(action, resource, context);

    return deniedFileResource(action, resource, context);
};

const deniedEvent = (event: PermissionEvaluation, context: DecisionContext): Denial | null => {
    if (!isResourceAction(event.action)) return null;

    let firstDenial: Denial | null = null;

    for (const resource of event.resources) {
        const denial = deniedResource(event.action, resource, context);

        if (denial?.hard) return denial;

        if (denial !== null) {
            firstDenial ??= denial;
        }
    }

    return firstDenial;
};

const applyDecision = (event: PermissionEvaluation, context: DecisionContext): void => {
    try {
        const denial = deniedEvent(event, context);

        if (denial === null) return;

        const effect = denial.hard ? "deny" : context.onUnpermittedPath;

        if (effect === "allow") return;

        if (effect === "deny") {
            event.effect = "deny";
            event.message = denial.message ?? `Blocked by sandbox: ${denialReason(denial.action, denial.target)}`;

            return;
        }

        if (event.effect === "deny") return;

        event.effect = "ask";
        event.message = `Sandbox approval required: ${denialReason(denial.action, denial.target)}`;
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
        if (event.tool === "cd") throw new Error(CD_BLOCKED_MESSAGE);
    });

    try {
        const permissionRegistration = await ctx.permission.hook("evaluate", (event) => {
            if (!isResourceAction(event.action)) return;

            return ctx.session.get({ sessionID: event.sessionID }).then(
                ({ location: { directory } }) => {
                    if (!path.isAbsolute(directory)) {
                        event.effect = "deny";
                        event.message = VERIFICATION_FAILED_MESSAGE;

                        return;
                    }

                    applyDecision(event, { directory, onUnpermittedPath, policy });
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
