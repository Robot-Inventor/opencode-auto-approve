import { afterAll, describe, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readCommandOutput } from "./host-command-preview.js";

const TEST_DIRECTORY = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-auto-approve-preview-"));
const DIGIT_SEQUENCE = "0123456789";
const LINE_REPETITIONS = 10;
const LONG_LINE = DIGIT_SEQUENCE.repeat(LINE_REPETITIONS);
const LONG_LINE_COUNT = 1_500;
const MAX_PREVIEW_LINES = 2_000;
const MAX_PREVIEW_KIBIBYTES = 50;
const BYTES_PER_KIBIBYTE = 1024;
const MAX_PREVIEW_BYTES = MAX_PREVIEW_KIBIBYTES * BYTES_PER_KIBIBYTE;
const NOTE_ALLOWANCE_BYTES = 512;
const BINARY_BYTES = 60_000;
const INVALID_UTF8_BYTE = 0xff;
const LINE_LIMIT_OVERFLOW = `${"a\n".repeat(MAX_PREVIEW_LINES)}a`;
const EXPECTED_CUT_BYTES = 3;
const NO_LINES = 0;

afterAll(() => {
    fs.rmSync(TEST_DIRECTORY, { force: true, recursive: true });
});

const writeOutput = (name: string, content: string): string => {
    const outputPath = path.join(TEST_DIRECTORY, name);

    fs.writeFileSync(outputPath, content);

    return outputPath;
};

describe("command output preview", () => {
    test("keeps complete lines when the byte limit cuts long lines", () => {
        const outputPath = writeOutput("long-lines.log", `${LONG_LINE}\n`.repeat(LONG_LINE_COUNT));
        const result = readCommandOutput(outputPath);
        const lines = result.output.split("\n").filter((line) => line !== "" && !line.includes("full output saved to"));

        expect(result.truncated).toBe(true);
        expect(lines.length).toBeGreaterThan(NO_LINES);
        expect(lines.every((line) => line === LONG_LINE)).toBe(true);
    });

    test("reports the exact omitted byte count at line boundaries", () => {
        const outputPath = writeOutput("line-overflow.log", LINE_LIMIT_OVERFLOW);
        const result = readCommandOutput(outputPath);

        expect(result.truncated).toBe(true);
        expect(result.output).toContain(`[${String(EXPECTED_CUT_BYTES)} bytes cut; full output saved to `);
    });

    test("caps the preview size for invalid UTF-8 output", () => {
        const outputPath = path.join(TEST_DIRECTORY, "binary.log");

        fs.writeFileSync(outputPath, Buffer.alloc(BINARY_BYTES, INVALID_UTF8_BYTE));

        const result = readCommandOutput(outputPath);

        expect(result.truncated).toBe(true);
        expect(Buffer.byteLength(result.output, "utf8")).toBeLessThanOrEqual(MAX_PREVIEW_BYTES + NOTE_ALLOWANCE_BYTES);
        expect(result.output).toContain("cut; full output saved to");
    });
});
