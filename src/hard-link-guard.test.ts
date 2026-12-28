import { describe, expect, test, vi } from "vitest";
import type { Context } from "@opencode/plugin/promise/plugin";
import type { MxcRuntime } from "./sandbox";
import type { SandboxPathPolicy } from "./path-policy";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { platform } from "./platform";
import { registerHardLinkGuard } from "./hard-link-guard";

interface ToolHookEvent {
    tool: string;
}

type Refresh = () => Pick<SandboxPathPolicy, "unresolvedHardLinks">;

interface Harness {
    fire: (tool: string) => void;
}

const createGuardHarness = async (refresh: Refresh): Promise<Harness> => {
    const holder: { hook: ((event: ToolHookEvent) => void) | null } = {
        hook: null
    };

    const ctx = {
        tool: {
            hook: (_name: string, callback: (event: ToolHookEvent) => void): Promise<{ dispose(): Promise<void> }> => {
                holder.hook = callback;

                return Promise.resolve({
                    dispose: (): Promise<void> => Promise.resolve()
                });
            }
        }
    } as unknown as Context;

    await registerHardLinkGuard(ctx, { refresh } as MxcRuntime);

    const registeredHook = holder.hook;

    if (registeredHook === null) throw new Error("hard link guard hook was not registered");

    return {
        fire: (tool: string): void => {
            registeredHook({ tool });
        }
    };
};

describe("hard link guard", () => {
    test("blocks the shell tool when hard links cannot be verified", async () => {
        const refresh = vi.fn<Refresh>(() => ({ unresolvedHardLinks: ["C:\\workspace\\key.pem"] }));
        const { fire } = await createGuardHarness(refresh);

        expect(() => {
            fire("shell");
        }).toThrow(/hard link/u);

        expect(refresh).toHaveBeenCalled();
    });

    test("lets the shell tool run when every hard link is verified", async () => {
        const refresh = vi.fn<Refresh>(() => ({ unresolvedHardLinks: [] }));
        const { fire } = await createGuardHarness(refresh);

        expect(() => {
            fire("shell");
        }).not.toThrow();
    });

    test("skips the workspace scan for tools other than the shell", async () => {
        const refresh = vi.fn<Refresh>(() => ({ unresolvedHardLinks: ["C:\\workspace\\key.pem"] }));
        const { fire } = await createGuardHarness(refresh);

        expect(() => {
            fire("read");
        }).not.toThrow();

        expect(refresh).not.toHaveBeenCalled();
    });
});

describe("listHardLinks", () => {
    const linkTest = process.platform === "win32" ? test : test.skip;

    linkTest("reports every path of a hard-linked file", () => {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "hardlink-list-test-")));
        const target = path.join(root, "target.txt");
        const alias = path.join(root, "alias.txt");

        try {
            fs.writeFileSync(target, "content", "utf8");
            fs.linkSync(target, alias);

            const links = platform.paths.listHardLinks(target);

            expect(links).not.toBeNull();
            expect(links?.map((link) => link.toLowerCase())).toContain(target.toLowerCase());
            expect(links?.map((link) => link.toLowerCase())).toContain(alias.toLowerCase());
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });
});
