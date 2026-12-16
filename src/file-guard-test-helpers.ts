import type { Context } from "@opencode/plugin/promise/plugin";
import type { SandboxOptions } from "./options.js";
import type { SandboxPathPolicy } from "./path-policy.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerFileAccessGuard } from "./file-guard.js";
import { test } from "vitest";

interface GuardEvent {
    action: string;
    effect: "allow" | "ask" | "deny";
    message?: string;
    metadata?: Record<string, unknown>;
    resources: string[];
    sessionID: string;
}

interface ToolBeforeEvent {
    tool: string;
}

interface Fixture {
    cleanup: () => void;
    deniedDirectory: string;
    outsideDirectory: string;
    policy: SandboxPathPolicy;
    readonlyDirectory: string;
    root: string;
    workspace: string;
}

interface GuardHarness {
    attemptCd: () => void;
    evaluate: (event: GuardEvent) => Promise<GuardEvent>;
    failSessionLookup: () => void;
    moveSession: (directory: string) => void;
    registration: { dispose: () => Promise<void> };
}

interface ListenerHolder {
    permission: ((event: GuardEvent) => Promise<void> | void) | null;
    tool: ((event: ToolBeforeEvent) => void) | null;
}

const windowsOnly = process.platform === "win32" ? test : test.skip;

const createEvent = (action: string, resources: string[], effect: GuardEvent["effect"] = "allow"): GuardEvent => ({
    action,
    effect,
    resources,
    sessionID: "ses_test"
});

const createSearchEvent = (
    action: string,
    searchDirectory: string | null,
    effect: GuardEvent["effect"] = "allow"
): GuardEvent => {
    const metadata: Record<string, unknown> = {};

    if (searchDirectory !== null) {
        metadata["path"] = searchDirectory;
    }

    return {
        action,
        effect,
        metadata,
        resources: ["*"],
        sessionID: "ses_test"
    };
};

const createDirectoryLink = (target: string, linkPath: string): void => {
    fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
};

const createFixture = (): Fixture => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "file-guard-test-"));
    const workspace = path.join(root, "workspace");
    const readonlyDirectory = path.join(root, "readonly");
    const deniedDirectory = path.join(workspace, "runtime");
    const outsideDirectory = path.join(root, "outside");

    fs.mkdirSync(workspace);
    fs.mkdirSync(readonlyDirectory);
    fs.mkdirSync(deniedDirectory);
    fs.mkdirSync(outsideDirectory);

    const policy: SandboxPathPolicy = {
        deniedPaths: [deniedDirectory],
        readonlyPaths: [readonlyDirectory],
        readwritePaths: [workspace]
    };

    return {
        cleanup: (): void => {
            fs.rmSync(root, { force: true, recursive: true });
        },
        deniedDirectory,
        outsideDirectory,
        policy,
        readonlyDirectory,
        root,
        workspace
    };
};

const setupGuard = async (
    workspace: string,
    policy: SandboxPathPolicy,
    onUnpermittedPath: SandboxOptions["onUnpermittedPath"] = "deny"
): Promise<GuardHarness> => {
    const holder: ListenerHolder = {
        permission: null,
        tool: null
    };

    let sessionDirectory = workspace;
    let sessionLookupFails = false;

    const ctx = {
        permission: {
            hook: (
                _name: string,
                callback: (event: GuardEvent) => Promise<void> | void
            ): Promise<{ dispose(): Promise<void> }> => {
                holder.permission = callback;

                return Promise.resolve({
                    dispose: (): Promise<void> => Promise.resolve()
                });
            }
        },
        session: {
            get: (): Promise<{ location: { directory: string } }> => {
                if (sessionLookupFails) return Promise.reject(new Error("session lookup failed"));

                return Promise.resolve({
                    location: {
                        directory: sessionDirectory
                    }
                });
            }
        },
        tool: {
            hook: (
                _name: string,
                callback: (event: ToolBeforeEvent) => void
            ): Promise<{ dispose(): Promise<void> }> => {
                holder.tool = callback;

                return Promise.resolve({
                    dispose: (): Promise<void> => Promise.resolve()
                });
            }
        }
    } as unknown as Context;

    const registration = await registerFileAccessGuard(ctx, policy, onUnpermittedPath);

    if (holder.permission === null || holder.tool === null) throw new Error("file guard hooks were not registered");

    const evaluate = holder.permission;
    const onTool = holder.tool;

    return {
        attemptCd: (): void => {
            onTool({
                tool: "cd"
            });
        },
        evaluate: async (event: GuardEvent): Promise<GuardEvent> => {
            await evaluate(event);

            return event;
        },
        failSessionLookup: (): void => {
            sessionLookupFails = true;
        },
        moveSession: (directory: string): void => {
            sessionDirectory = directory;
        },
        registration
    };
};

export { createDirectoryLink, createEvent, createFixture, createSearchEvent, setupGuard, windowsOnly };
