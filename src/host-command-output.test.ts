import { afterAll, describe, expect, test } from "vitest";
import { cleanupStaleCommandOutputs, createShellOutput, openCommandOutput } from "./host-command-output.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_PROJECT_ID = "prj_test";
const ONE_CHAR = 1;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;
const STALE_OUTPUT_AGE_MS =
    (DAYS_PER_WEEK + ONE_CHAR) * HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;

const TEST_DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-test-"));

process.env["XDG_DATA_HOME"] = TEST_DATA_ROOT;

afterAll(() => {
    fs.rmSync(TEST_DATA_ROOT, { force: true, recursive: true });
});

describe("command output storage", () => {
    test("stores output under the OpenCode shell directory", () => {
        const { outputPath, shellID } = createShellOutput(TEST_PROJECT_ID);

        expect(outputPath).toBe(
            path.join(TEST_DATA_ROOT, "opencode", "shell", TEST_PROJECT_ID, `${shellID}-unsandboxed.out`)
        );

        expect(fs.existsSync(path.dirname(outputPath))).toBe(true);

        fs.rmSync(outputPath, { force: true });
    });

    test("removes stale unsandboxed outputs and keeps fresh and unrelated outputs", () => {
        const stale = createShellOutput(TEST_PROJECT_ID);
        const fresh = createShellOutput(TEST_PROJECT_ID);
        const unrelated = path.join(path.dirname(stale.outputPath), "sh_aaaaaaaaaaaa-builtin.out");

        fs.writeFileSync(stale.outputPath, "stale");
        fs.writeFileSync(fresh.outputPath, "fresh");
        fs.writeFileSync(unrelated, "builtin");

        const oldTime = new Date(Date.now() - STALE_OUTPUT_AGE_MS);

        fs.utimesSync(stale.outputPath, oldTime, oldTime);
        fs.utimesSync(unrelated, oldTime, oldTime);
        cleanupStaleCommandOutputs();

        expect(fs.existsSync(stale.outputPath)).toBe(false);
        expect(fs.existsSync(fresh.outputPath)).toBe(true);
        expect(fs.existsSync(unrelated)).toBe(true);

        fs.rmSync(fresh.outputPath, { force: true });
        fs.rmSync(unrelated, { force: true });
    });

    test("keeps active output files during cleanup", () => {
        const { outputPath } = createShellOutput(TEST_PROJECT_ID);
        const writer = openCommandOutput(outputPath);

        writer.write(Buffer.from("active"));

        const oldTime = new Date(Date.now() - STALE_OUTPUT_AGE_MS);

        fs.utimesSync(outputPath, oldTime, oldTime);
        cleanupStaleCommandOutputs();

        expect(fs.existsSync(outputPath)).toBe(true);

        writer.close();
        cleanupStaleCommandOutputs();

        expect(fs.existsSync(outputPath)).toBe(false);
    });
});
