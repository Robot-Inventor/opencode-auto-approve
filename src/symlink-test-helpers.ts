import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const probeDirectoryLinks = (): boolean => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "symlink-probe-"));

    try {
        const target = path.join(root, "target");
        const link = path.join(root, "link");

        fs.mkdirSync(target);
        fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");

        return true;
    } catch {
        return false;
    } finally {
        fs.rmSync(root, { force: true, recursive: true });
    }
};

const canCreateDirectoryLink = probeDirectoryLinks();

const createDirectoryLink = (target: string, linkPath: string): void => {
    fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
};

export { canCreateDirectoryLink, createDirectoryLink };
