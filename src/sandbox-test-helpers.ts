import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shellInvocation } from "./shell";
import { spawnSync } from "node:child_process";

const DEFAULT_SANDBOX_SHELL = process.platform === "win32" ? "C:\\Windows\\System32\\cmd.exe" : "/bin/sh";
const SUCCESS_EXIT_CODE = 0;
const TEST_CONFIG_DIRECTORY = path.join(os.tmpdir(), "opencode-auto-approve-config");

interface ShellTestEvent {
    command: string;
    cwd: string;
    env: Record<string, string | undefined>;
    shell: string;
    timeout: number;
}

interface TestRuntime {
    prepare(event: ShellTestEvent): void;
}

interface SpawnResult {
    status: number | null;
    stderr: string;
    stdout: string;
}

const createEvent = (workspace: string, command = "echo hi", shell = DEFAULT_SANDBOX_SHELL): ShellTestEvent => ({
    command,
    cwd: workspace,
    env: { ...process.env },
    shell,
    timeout: 0
});

const createTempWorkspace = (...directories: readonly string[]): string => {
    const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-")));

    for (const directory of directories) {
        fs.mkdirSync(path.join(workspace, directory));
    }

    return workspace;
};

const runPrepared = (runtime: TestRuntime, event: ShellTestEvent): SpawnResult => {
    runtime.prepare(event);

    const invocation = shellInvocation(event.shell, event.command);
    const result = spawnSync(event.shell, invocation.args, {
        cwd: event.cwd,
        encoding: "utf8",
        env: event.env,
        windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });

    return {
        status: result.status,
        stderr: result.stderr,
        stdout: result.stdout
    };
};

export {
    DEFAULT_SANDBOX_SHELL,
    SUCCESS_EXIT_CODE,
    TEST_CONFIG_DIRECTORY,
    createEvent,
    createTempWorkspace,
    runPrepared
};
