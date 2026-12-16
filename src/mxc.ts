import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { type } from "arktype";

const MXC_CONFIG_ENV = "OPENCODE_AUTO_APPROVE_MXC_CONFIG";
const MXC_LAUNCH_ENV = "OPENCODE_AUTO_APPROVE_MXC_LAUNCH";
const PROBE_TIMEOUT_MS = 15_000;
const SUCCESS_EXIT_CODE = 0;
const RUNTIME_DIRECTORY_PREFIX = "opencode-auto-approve-";
const MIN_PROCESS_ID = 1;
const SIGNAL_CHECK = 0;

const resolveArch = (): "arm64" | "x64" => {
    if (process.arch === "arm64") return "arm64";
    if (process.arch === "x64") return "x64";

    throw new Error(`MXC does not support the Windows architecture: ${process.arch}`);
};

const resolveWxcExecutable = (): string => {
    const arch = resolveArch();
    const require = createRequire(import.meta.url);
    const packageJson = require.resolve("@microsoft/mxc-sdk/package.json");
    const executable = path.join(path.dirname(packageJson), "bin", arch, "wxc-exec.exe");

    if (!fs.existsSync(executable)) {
        throw new Error(`MXC executable was not found: ${executable}`);
    }

    return executable;
};

const probeOutputSchema = type({
    "error?": "unknown",
    "probes?": {
        "baseContainerSupportsDenyPaths?": "boolean"
    },
    "tier?": "string"
});

type ProbeOutput = typeof probeOutputSchema.infer;

const probeJsonSchema = type("string.json.parse");

const parseProbeOutput = (stdout: string): ProbeOutput => {
    try {
        return probeOutputSchema.assert(probeJsonSchema.assert(stdout));
    } catch (error) {
        throw new Error("MXC probe returned invalid output", { cause: error });
    }
};

const probeMxc = (executable: string): void => {
    const result = spawnSync(executable, ["--probe"], {
        encoding: "utf8",
        timeout: PROBE_TIMEOUT_MS,
        windowsHide: true
    });

    if (typeof result.error !== "undefined") {
        throw new Error(`MXC probe failed: ${result.error.message}`, { cause: result.error });
    }

    if (result.status !== SUCCESS_EXIT_CODE) {
        const stderr = result.stderr.trim();
        const detail = stderr || result.stdout.trim() || `exit code ${String(result.status)}`;

        throw new Error(`MXC is not available on this Windows host: ${detail}`);
    }

    const { error: probeError, probes, tier } = parseProbeOutput(result.stdout);

    if (typeof probeError !== "undefined") {
        const detail = typeof probeError === "string" ? probeError : JSON.stringify(probeError);

        throw new Error(`MXC is not available on this Windows host: ${detail}`);
    }

    if (typeof tier === "undefined") {
        throw new Error("MXC is not available on this Windows host: processcontainer is unsupported");
    }

    if (probes?.baseContainerSupportsDenyPaths !== true) {
        throw new Error("MXC cannot enforce denied paths on this Windows host");
    }
};

const isProcessAlive = (pid: number): boolean => {
    try {
        process.kill(pid, SIGNAL_CHECK);

        return true;
    } catch {
        return false;
    }
};

const listEntries = (base: string): fs.Dirent[] => {
    try {
        return fs.readdirSync(base, { withFileTypes: true });
    } catch {
        return [];
    }
};

const removeDirectorySafely = (directory: string): boolean => {
    try {
        fs.rmSync(directory, { force: true, recursive: true });

        return true;
    } catch {
        return false;
    }
};

const cleanupStaleRuntimeDirectories = (base: string): void => {
    const entries = listEntries(base);

    for (const entry of entries) {
        const isRuntimeDirectory = entry.isDirectory() && entry.name.startsWith(RUNTIME_DIRECTORY_PREFIX);

        if (isRuntimeDirectory) {
            const remainder = entry.name.slice(RUNTIME_DIRECTORY_PREFIX.length);
            const match = /^(?<pid>\d+)-/u.exec(remainder);
            const pidText = match?.groups?.["pid"];
            const validText = typeof pidText === "string";
            const pid = validText ? Number(pidText) : Number.NaN;
            const numericPid = Number.isInteger(pid) && pid >= MIN_PROCESS_ID;
            const validPid = validText && numericPid;
            const active = validPid && (pid === process.pid || isProcessAlive(pid));
            const stale = validPid && !active;

            if (stale) {
                removeDirectorySafely(path.join(base, entry.name));
            }
        }
    }
};

const createRuntimeDirectory = (): string => {
    const { LOCALAPPDATA } = process.env;
    const base = LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");

    fs.mkdirSync(base, { recursive: true });
    cleanupStaleRuntimeDirectories(base);

    return fs.mkdtempSync(path.join(base, `${RUNTIME_DIRECTORY_PREFIX}${String(process.pid)}-`));
};

export { createRuntimeDirectory, MXC_CONFIG_ENV, MXC_LAUNCH_ENV, probeMxc, resolveWxcExecutable };
