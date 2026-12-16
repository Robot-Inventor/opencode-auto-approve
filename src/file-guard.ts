import {
    type SandboxPathPolicy,
    hasAllowedPathWithin,
    hasDeniedPathWithin,
    isPathAllowed,
    resolveRealPath,
    resolveRequestedPath
} from "./path-policy.js";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission";
import path from "node:path";

type ResourceAction = "edit" | "external_directory" | "read";
type SearchAction = "glob" | "grep";
type GuardedAction = ResourceAction | SearchAction;

interface ResourceCheck {
    action: ResourceAction;
    policy: SandboxPathPolicy;
    resource: string;
    workspace: string;
}

interface SearchCheck {
    action: SearchAction;
    metadata: Record<string, unknown> | undefined;
    policy: SandboxPathPolicy;
    workspace: string;
}

const TRAILING_WILDCARD = /[\\/]\*$/u;
const TRAILING_SEPARATORS = /[\\/]+$/u;
const WINDOWS_DRIVE_ROOT = /^[A-Za-z]:$/u;
const ENVIRONMENT_PREFIX = /^[A-Za-z][A-Za-z0-9._-]+:/u;
const SEARCH_WILDCARD = /[*?]/u;
const WINDOWS_ROOT_SUFFIX = "\\";
const SEARCH_PATH_KEY = "path";
const DEFAULT_SEARCH_PATH = ".";
const CD_TOOL = "cd";
const UNKNOWN_SHELL_BOUNDARY = "*";
const CD_BLOCKED_MESSAGE = "Blocked by sandbox: changing the working directory is not allowed.";
const VERIFICATION_FAILED_MESSAGE = "Blocked by sandbox: unable to verify the requested path.";

const isResourceAction = (action: string): action is ResourceAction =>
    action === "read" || action === "edit" || action === "external_directory";

const isSearchAction = (action: string): action is SearchAction => action === "grep" || action === "glob";

const isSkillUri = (resource: string): boolean => resource.startsWith("skill://");

const resolveExternalDirectoryTarget = (resource: string): string | null => {
    const withoutStar = resource.replace(TRAILING_WILDCARD, "");

    if (SEARCH_WILDCARD.test(withoutStar)) return null;

    const trimmed = withoutStar.replace(TRAILING_SEPARATORS, "");

    if (WINDOWS_DRIVE_ROOT.test(trimmed)) return `${trimmed}${WINDOWS_ROOT_SUFFIX}`;

    return trimmed === "" ? resource : trimmed;
};

const searchPath = (metadata: Record<string, unknown>): string | null => {
    if (!(SEARCH_PATH_KEY in metadata)) return null;

    const value = metadata[SEARCH_PATH_KEY];

    return typeof value === "string" && value !== "" ? value : DEFAULT_SEARCH_PATH;
};

const deniedMessage = (action: GuardedAction, target: string): string => {
    if (action === "edit") return `Blocked by sandbox: write access to ${target} is outside the allowed sandbox paths.`;

    if (action === "read") return `Blocked by sandbox: read access to ${target} is outside the allowed sandbox paths.`;

    if (isSearchAction(action)) {
        return `Blocked by sandbox: search access to ${target} could reach files outside the allowed sandbox paths.`;
    }

    return `Blocked by sandbox: access to ${target} is outside the allowed sandbox paths.`;
};

const isEnvironmentPrefixed = (value: string): boolean => ENVIRONMENT_PREFIX.test(value);

const deniedResource = ({ action, policy, resource, workspace }: ResourceCheck): string | null => {
    if (isSkillUri(resource)) return null;
    if (isEnvironmentPrefixed(resource)) return deniedMessage(action, resource);

    if (action === "external_directory") {
        if (resource === UNKNOWN_SHELL_BOUNDARY) return null;

        const directory = resolveExternalDirectoryTarget(resource);

        if (directory === null) return deniedMessage(action, resource);

        const resolved = resolveRealPath(path.resolve(workspace, directory));
        const allowed = isPathAllowed(policy, resolved, "read") || hasAllowedPathWithin(policy, resolved);

        return allowed ? null : deniedMessage(action, resolved);
    }

    const resolved = resolveRealPath(path.resolve(workspace, resource));
    const access = action === "edit" ? "write" : "read";

    return isPathAllowed(policy, resolved, access) ? null : deniedMessage(action, resolved);
};

const deniedSearch = ({ action, metadata, policy, workspace }: SearchCheck): string | null => {
    if (!metadata) return deniedMessage(action, DEFAULT_SEARCH_PATH);

    const requested = searchPath(metadata);

    if (requested === null) return deniedMessage(action, DEFAULT_SEARCH_PATH);
    if (isEnvironmentPrefixed(requested)) return deniedMessage(action, requested);
    if (SEARCH_WILDCARD.test(requested)) return deniedMessage(action, requested);

    const resolved = resolveRealPath(resolveRequestedPath(requested, workspace));
    const allowed = isPathAllowed(policy, resolved, "read") && !hasDeniedPathWithin(policy, resolved);

    return allowed ? null : deniedMessage(action, resolved);
};

const deniedEvent = (workspace: string, policy: SandboxPathPolicy, event: PermissionEvaluation): string | null => {
    if (isSearchAction(event.action)) {
        return deniedSearch({
            action: event.action,
            metadata: event.metadata,
            policy,
            workspace
        });
    }

    if (!isResourceAction(event.action)) return null;

    for (const resource of event.resources) {
        const message = deniedResource({
            action: event.action,
            policy,
            resource,
            workspace
        });

        if (message !== null) return message;
    }

    return null;
};

const applyDecision = (event: PermissionEvaluation, directory: string, policy: SandboxPathPolicy): void => {
    try {
        const message = deniedEvent(directory, policy, event);

        if (message !== null) {
            event.effect = "deny";
            event.message = message;
        }
    } catch {
        event.effect = "deny";
        event.message = VERIFICATION_FAILED_MESSAGE;
    }
};

const registerFileAccessGuard = async (
    ctx: Context,
    policy: SandboxPathPolicy
): Promise<{ dispose(): Promise<void> }> => {
    const cdRegistration = await ctx.tool.hook("execute.before", (event) => {
        if (event.tool === CD_TOOL) throw new Error(CD_BLOCKED_MESSAGE);
    });

    try {
        const permissionRegistration = await ctx.permission.hook("evaluate", (event: PermissionEvaluation) => {
            if (!isResourceAction(event.action) && !isSearchAction(event.action)) return;

            return ctx.session.get({ sessionID: event.sessionID }).then(
                (session) => {
                    const { directory } = session.location;

                    if (!path.isAbsolute(directory)) {
                        event.effect = "deny";
                        event.message = VERIFICATION_FAILED_MESSAGE;

                        return;
                    }

                    applyDecision(event, directory, policy);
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
