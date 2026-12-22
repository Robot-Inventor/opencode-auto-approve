import fs from "node:fs";

const readDirectoryEntries = (directory: string): fs.Dirent[] => {
    try {
        return fs.readdirSync(directory, { withFileTypes: true });
    } catch {
        return [];
    }
};

const statOrNull = (value: string): fs.Stats | null => {
    try {
        return fs.statSync(value, { throwIfNoEntry: false }) ?? null;
    } catch {
        return null;
    }
};

export { readDirectoryEntries, statOrNull };
