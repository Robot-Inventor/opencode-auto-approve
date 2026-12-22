import {
    type CollectorState,
    type SearchEntry,
    type SearchMatch,
    buildGlobArgs,
    buildGrepArgs,
    collectGlobLine,
    collectGrepLine,
    parseGlobInput,
    parseGrepInput,
    resolveSearchPath
} from "./search";
import { type ValidateExitOptions, renderGlobEntries, renderGrepMatches, validateExit } from "./search-render";
import { isPathWithin, resolveRealPath } from "./path-utils";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { HostProcessResult } from "./host-process";
import type { MxcRuntime } from "./sandbox";
import type { ToolContext } from "@opencode/plugin/promise/tool";
import { isAlwaysBlockedPath } from "./sensitive-paths";
import path from "node:path";
import { platform } from "./platform";

const SEARCH_TIMEOUT_MS = 30_000;
const MILLISECONDS_PER_SECOND = 1000;
const DEFAULT_PATH = ".";
const WINDOWS_SEPARATOR = "\\";

interface SearchDependencies {
    ctx: Context;
    realWorkspace: string;
    runtime: MxcRuntime;
    workspace: string;
}

interface SearchToolResult {
    content: string;
    metadata: Record<string, boolean | number>;
    output: unknown;
}

type RipgrepOptions = ValidateExitOptions & { args: string[]; onStdoutLine: (line: string) => boolean };

interface SearchRunOptions<T> {
    action: "glob" | "grep";
    args: (target: string) => string[];
    collect: (state: CollectorState<T>, line: string) => boolean;
    displayPath: string;
    globErrorLabel: "include" | "pattern";
    input: { limit: number; path: string | null; pattern: string };
    metadata: Record<string, unknown>;
}

const toolSource = (context: ToolContext): { id: string; messageID: string; type: "tool" } => ({
    id: context.id,
    messageID: context.messageID,
    type: "tool"
});

const assertAllowedSearchTarget = (target: string, dependencies: SearchDependencies): string => {
    const absoluteTarget = path.resolve(target);
    const resolved = resolveRealPath(absoluteTarget);
    const blocked =
        isAlwaysBlockedPath(absoluteTarget, dependencies.workspace) ||
        isAlwaysBlockedPath(resolved, dependencies.realWorkspace);

    if (blocked) throw new Error(`Blocked by sandbox: access to ${absoluteTarget} is not allowed.`);

    return resolved;
};

const assertExternalPermission = async (ctx: Context, context: ToolContext, target: string): Promise<void> => {
    const directory = resolveRealPath(path.resolve(ctx.location.directory));
    const projectDirectory = resolveRealPath(path.resolve(ctx.location.project.directory));
    const projectRoot = path.parse(projectDirectory).root;
    const roots =
        projectDirectory.toLowerCase() === projectRoot.toLowerCase() ? [directory] : [directory, projectDirectory];

    if (roots.some((root) => isPathWithin(root, target))) return;

    const resource = path.join(target, "*").replaceAll(WINDOWS_SEPARATOR, "/");

    await ctx.permission.assert({
        action: "external_directory",
        agent: context.agent,
        resources: [resource],
        save: [resource],
        sessionID: context.sessionID,
        source: toolSource(context)
    });
};

const runRipgrep = async (
    dependencies: SearchDependencies,
    context: ToolContext,
    options: RipgrepOptions
): Promise<HostProcessResult> => {
    const { args, displayPath, globErrorLabel, hasOutput, onStdoutLine } = options;
    const { runtime, realWorkspace: cwd } = dependencies;
    const { signal } = context;
    const executable = platform.shell.resolveRipgrepExecutable();
    const result = await runtime.run({ args, cwd, executable, onStdoutLine, signal, timeoutMs: SEARCH_TIMEOUT_MS });

    if (result.cancelled) throw new Error("Search cancelled.");

    if (result.timedOut) {
        throw new Error(
            `Search timed out after ${String(SEARCH_TIMEOUT_MS / MILLISECONDS_PER_SECOND)} seconds. Consider using a more specific path or pattern.`
        );
    }

    if (!result.stoppedEarly) {
        validateExit(result, { displayPath, globErrorLabel, hasOutput });
    }

    return result;
};

const createCollectorState = <T>(limit: number, realWorkspace: string): CollectorState<T> => ({
    cwd: realWorkspace,
    items: [],
    limit,
    realWorkspace,
    truncated: false,
    workspace: realWorkspace
});

const executeSearch = async <T>(
    dependencies: SearchDependencies,
    context: ToolContext,
    options: SearchRunOptions<T>
): Promise<CollectorState<T>> => {
    const target = resolveSearchPath(options.input, dependencies.workspace);
    const resolvedTarget = assertAllowedSearchTarget(target, dependencies);

    await assertExternalPermission(dependencies.ctx, context, resolvedTarget);
    await dependencies.ctx.permission.assert({
        action: options.action,
        agent: context.agent,
        metadata: options.metadata,
        resources: [options.input.pattern],
        save: ["*"],
        sessionID: context.sessionID,
        source: toolSource(context)
    });

    const state = createCollectorState<T>(options.input.limit, dependencies.realWorkspace);

    await runRipgrep(dependencies, context, {
        args: options.args(resolvedTarget),
        displayPath: options.displayPath,
        globErrorLabel: options.globErrorLabel,
        hasOutput: () => Boolean(state.items.length),
        onStdoutLine: (line) => options.collect(state, line)
    });

    return state;
};

const executeGrep = async (
    dependencies: SearchDependencies,
    rawInput: unknown,
    context: ToolContext
): Promise<SearchToolResult> => {
    const input = parseGrepInput(rawInput);
    const metadata: Record<string, unknown> = {
        caseSensitive: input.caseSensitive,
        limit: input.limit,
        literal: input.literal,
        root: DEFAULT_PATH
    };

    if (input.include !== null) {
        metadata["include"] = input.include;
    }

    if (input.path !== null) {
        metadata["path"] = input.path;
    }

    const state = await executeSearch<SearchMatch>(dependencies, context, {
        action: "grep",
        args: (target) => buildGrepArgs(input, target),
        collect: collectGrepLine,
        displayPath: input.path ?? DEFAULT_PATH,
        globErrorLabel: "include",
        input,
        metadata
    });

    const rendered = renderGrepMatches(state.items, state.truncated, dependencies.realWorkspace);

    return {
        content: rendered.content,
        metadata: {
            matches: state.items.length,
            truncated: rendered.truncated
        },
        output: state.items
    };
};

const executeGlob = async (
    dependencies: SearchDependencies,
    rawInput: unknown,
    context: ToolContext
): Promise<SearchToolResult> => {
    const input = parseGlobInput(rawInput);
    const metadata: Record<string, unknown> = {
        hidden: input.hidden,
        limit: input.limit,
        root: input.path ?? DEFAULT_PATH
    };

    if (input.path !== null) {
        metadata["path"] = input.path;
    }

    const state = await executeSearch<SearchEntry>(dependencies, context, {
        action: "glob",
        args: (target) => buildGlobArgs(input, target),
        collect: collectGlobLine,
        displayPath: input.path ?? DEFAULT_PATH,
        globErrorLabel: "pattern",
        input,
        metadata
    });

    return {
        content: renderGlobEntries(state.items, state.truncated, dependencies.realWorkspace),
        metadata: {
            count: state.items.length,
            truncated: state.truncated
        },
        output: state.items
    };
};

const registerSandboxedSearch = async (ctx: Context, runtime: MxcRuntime): Promise<{ dispose(): Promise<void> }> => {
    const workspace = path.resolve(ctx.location.directory);
    const dependencies: SearchDependencies = {
        ctx,
        realWorkspace: resolveRealPath(workspace),
        runtime,
        workspace
    };

    return ctx.tool.transform((editor) => {
        editor.update("grep", (tool) => {
            tool.execute = (input, context): Promise<SearchToolResult> => executeGrep(dependencies, input, context);
        });

        editor.update("glob", (tool) => {
            tool.execute = (input, context): Promise<SearchToolResult> => executeGlob(dependencies, input, context);
        });
    });
};

export { registerSandboxedSearch };
