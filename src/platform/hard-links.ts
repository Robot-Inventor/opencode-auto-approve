import path from "node:path";
import { spawnSync } from "node:child_process";
import { statOrNull } from "../fs-utils";

const FSUTIL_TIMEOUT_MS = 5_000;
const FSUTIL_LINK_LINE = /^[\\/].+/u;
const MINIMUM_HARD_LINK_COUNT = 1;
const SUCCESS_EXIT_CODE = 0;

const listHardLinks = (file: string): readonly string[] | null => {
    const target = statOrNull(file);

    // A file that vanished since the scan has no links left to verify; the path-based deny rules still cover it.
    if (target === null) return [];

    const systemRoot = process.env["SystemRoot"] ?? "C:\\Windows";
    const result = spawnSync(path.join(systemRoot, "System32", "fsutil.exe"), ["hardlink", "list", file], {
        encoding: "utf8",
        timeout: FSUTIL_TIMEOUT_MS,
        windowsHide: true
    });

    if (result.status !== SUCCESS_EXIT_CODE) return null;

    const driveRoot = path.parse(file).root;
    const links = result.stdout
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => FSUTIL_LINK_LINE.test(line))
        .map((line) => path.join(driveRoot, line));

    // fsutil writes OEM-encoded output that garbles non-ASCII paths, so a parsed line only counts when it refers to
    // the same file as the target (hard links share dev and ino). Any mismatch or an empty listing means the output
    // could not be trusted, and null routes the file to the unresolvable refusal instead of a wrong "verified".
    const isSameFile = (link: string): boolean => {
        const stats = statOrNull(link);

        return stats !== null && stats.dev === target.dev && stats.ino === target.ino;
    };

    return links.length >= MINIMUM_HARD_LINK_COUNT && links.every(isSameFile) ? links : null;
};

export { listHardLinks };
