import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import { listHardLinks } from "./hard-links";
import os from "node:os";
import path from "node:path";

vi.mock("node:child_process", () => ({
    spawnSync: vi.fn()
}));

const SUCCESS_EXIT_CODE = 0;

const FAILURE_EXIT_CODE = 1;

const ROOT_TRAILING_SEPARATOR_LENGTH = 1;

const mockedSpawnSync = vi.mocked(spawnSync);

const fsutilResult = (stdout: string, status = SUCCESS_EXIT_CODE): SpawnSyncReturns<string> =>
    ({
        status,
        stderr: "",
        stdout
    }) as unknown as SpawnSyncReturns<string>;

// fsutil prints paths relative to the volume root, without the drive letter.
const volumeRelative = (file: string): string => {
    const { root } = path.parse(file);
    // The root's trailing separator doubles as the volume-relative form's leading separator.
    const { length } = root;

    return file.slice(length - ROOT_TRAILING_SEPARATOR_LENGTH);
};

const linkProbe = (): boolean => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hard-links-list-probe-"));

    try {
        const target = path.join(root, "target.txt");

        fs.writeFileSync(target, "content", "utf8");
        fs.linkSync(target, path.join(root, "alias.txt"));

        return true;
    } catch {
        return false;
    } finally {
        fs.rmSync(root, { force: true, recursive: true });
    }
};

const linkTest = linkProbe() ? test : test.skip;

describe("listHardLinks", () => {
    beforeEach(() => {
        mockedSpawnSync.mockReset();
    });

    test("returns null when fsutil exits non-zero", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "hard-links-list-test-"));
        const target = path.join(root, "target.txt");

        try {
            fs.writeFileSync(target, "content", "utf8");
            mockedSpawnSync.mockReturnValue(fsutilResult("", FAILURE_EXIT_CODE));

            expect(listHardLinks(target)).toBeNull();
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    test("returns null when no output line parses as a path", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "hard-links-list-test-"));
        const target = path.join(root, "target.txt");

        try {
            fs.writeFileSync(target, "content", "utf8");
            mockedSpawnSync.mockReturnValue(fsutilResult("localized header line without a path\r\n"));

            expect(listHardLinks(target)).toBeNull();
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    test("returns null when a parsed path does not refer to the target file", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "hard-links-list-test-"));
        const target = path.join(root, "target.txt");

        try {
            fs.writeFileSync(target, "content", "utf8");
            const garbled = volumeRelative(path.join(root, "\u2039e\u2039X\u2038g\u0096\u00d2I\u2039cacert.pem"));

            mockedSpawnSync.mockReturnValue(fsutilResult(`${garbled}\r\n`));

            expect(listHardLinks(target)).toBeNull();
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    linkTest("returns every listed path when each refers to the target file", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "hard-links-list-test-"));
        const target = path.join(root, "target.txt");
        const alias = path.join(root, "alias.txt");

        try {
            fs.writeFileSync(target, "content", "utf8");
            fs.linkSync(target, alias);
            mockedSpawnSync.mockReturnValue(fsutilResult(`${volumeRelative(target)}\r\n${volumeRelative(alias)}`));

            const links = listHardLinks(target);

            expect(links).not.toBeNull();
            expect(links).toContain(target);
            expect(links).toContain(alias);
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    test("treats a target that vanished since the scan as having no links", () => {
        const missing = path.join(os.tmpdir(), "hard-links-list-missing", "gone.txt");

        mockedSpawnSync.mockReturnValue(fsutilResult("\\irrelevant\\gone.txt"));

        expect(listHardLinks(missing)).toEqual([]);
    });
});
