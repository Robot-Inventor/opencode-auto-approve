import {
    type GlobCollectorState,
    type GrepCollectorState,
    collectGlobLine,
    collectGrepLine,
    runRipgrep
} from "./ripgrep-runner.js";
import {
    type GlobInput,
    type GrepInput,
    buildGlobArgs,
    buildGrepArgs,
    parseGlobInput,
    parseGrepInput,
    resolveSearchPath
} from "./search-input.js";
import { renderGlobEntries, renderGrepMatches } from "./search-render.js";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { MxcRuntime } from "./sandbox.js";
import type { ToolContext } from "@opencode/plugin/promise/tool";
import path from "node:path";

const DEFAULT_PATH = ".";
const NO_OUTPUT_COUNT = 0;
const PARENT_DIRECTORY = "..";
const WINDOWS_SEPARATOR = "\\";
const POSIX_SEPARATOR = "/";

interface SearchDependencies {
    ctx: Context;
    runtime: MxcRuntime;
    workspace: string;
}

interface SearchToolResult {
    content: string;
    metadata: Record<string, boolean | number>;
    output: unknown;
}

const isWithin = (root: string, target: string): boolean => {
    const relative = path.relative(root, target);
    const startsWithParent = relative === PARENT_DIRECTORY || relative.startsWith(`${PARENT_DIRECTORY}${path.sep}`);

    return relative === "" || (!path.isAbsolute(relative) && !startsWithParent);
};

const internalRoots = (ctx: Context): string[] => {
    const directory = path.resolve(ctx.location.directory);
    const projectDirectory = path.resolve(ctx.location.project.directory);
    const projectRoot = path.parse(projectDirectory).root;
    const isFilesystemRoot = projectDirectory.toLowerCase() === projectRoot.toLowerCase();

    return isFilesystemRoot ? [directory] : [directory, projectDirectory];
};

const assertExternalPermission = async (ctx: Context, context: ToolContext, target: string): Promise<void> => {
    const isInternal = internalRoots(ctx).some((root) => isWithin(root, target));

    if (isInternal) return;

    const resource = path.join(target, "*").replaceAll(WINDOWS_SEPARATOR, POSIX_SEPARATOR);

    await ctx.permission.assert({
        action: "external_directory",
        agent: context.agent,
        resources: [resource],
        save: [resource],
        sessionID: context.sessionID,
        source: {
            id: context.id,
            messageID: context.messageID,
            type: "tool"
        }
    });
};

const assertGrepPermission = async (ctx: Context, input: GrepInput, context: ToolContext): Promise<void> => {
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

    await ctx.permission.assert({
        action: "grep",
        agent: context.agent,
        metadata,
        resources: [input.pattern],
        save: ["*"],
        sessionID: context.sessionID,
        source: {
            id: context.id,
            messageID: context.messageID,
            type: "tool"
        }
    });
};

const assertGlobPermission = async (ctx: Context, input: GlobInput, context: ToolContext): Promise<void> => {
    const metadata: Record<string, unknown> = {
        hidden: input.hidden,
        limit: input.limit,
        root: input.path ?? DEFAULT_PATH
    };

    if (input.path !== null) {
        metadata["path"] = input.path;
    }

    await ctx.permission.assert({
        action: "glob",
        agent: context.agent,
        metadata,
        resources: [input.pattern],
        save: ["*"],
        sessionID: context.sessionID,
        source: {
            id: context.id,
            messageID: context.messageID,
            type: "tool"
        }
    });
};

const executeGrep = async (
    dependencies: SearchDependencies,
    rawInput: unknown,
    context: ToolContext
): Promise<SearchToolResult> => {
    const input = parseGrepInput(rawInput);
    const target = resolveSearchPath(input, dependencies.workspace);

    await assertExternalPermission(dependencies.ctx, context, target);
    await assertGrepPermission(dependencies.ctx, input, context);

    const state: GrepCollectorState = {
        cwd: dependencies.workspace,
        limit: input.limit,
        matches: [],
        truncated: false,
        workspace: dependencies.workspace
    };

    await runRipgrep({
        args: buildGrepArgs(input, target),
        cwd: dependencies.workspace,
        displayPath: input.path ?? DEFAULT_PATH,
        globErrorLabel: "include",
        hasOutput: () => state.matches.length > NO_OUTPUT_COUNT,
        onStdoutLine: (line) => collectGrepLine(state, line),
        runtime: dependencies.runtime,
        signal: context.signal
    });

    const rendered = renderGrepMatches(state.matches, state.truncated, dependencies.workspace);

    return {
        content: rendered.content,
        metadata: {
            matches: state.matches.length,
            truncated: rendered.truncated
        },
        output: state.matches
    };
};

const executeGlob = async (
    dependencies: SearchDependencies,
    rawInput: unknown,
    context: ToolContext
): Promise<SearchToolResult> => {
    const input = parseGlobInput(rawInput);
    const target = resolveSearchPath(input, dependencies.workspace);

    await assertExternalPermission(dependencies.ctx, context, target);
    await assertGlobPermission(dependencies.ctx, input, context);

    const state: GlobCollectorState = {
        cwd: dependencies.workspace,
        entries: [],
        limit: input.limit,
        truncated: false,
        workspace: dependencies.workspace
    };

    await runRipgrep({
        args: buildGlobArgs(input, target),
        cwd: dependencies.workspace,
        displayPath: input.path ?? DEFAULT_PATH,
        globErrorLabel: "pattern",
        hasOutput: () => state.entries.length > NO_OUTPUT_COUNT,
        onStdoutLine: (line) => collectGlobLine(state, line),
        runtime: dependencies.runtime,
        signal: context.signal
    });

    return {
        content: renderGlobEntries(state.entries, state.truncated, dependencies.workspace),
        metadata: {
            count: state.entries.length,
            truncated: state.truncated
        },
        output: state.entries
    };
};

const registerSandboxedSearch = async (ctx: Context, runtime: MxcRuntime): Promise<{ dispose(): Promise<void> }> => {
    const workspace = path.resolve(ctx.location.directory);
    const dependencies: SearchDependencies = {
        ctx,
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
