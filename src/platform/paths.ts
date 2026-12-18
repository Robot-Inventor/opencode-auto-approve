import fs from "node:fs";
import path from "node:path";
import { resolveRealPath } from "../real-path";

const canonicalizePath = (value: string): string => {
    try {
        return resolveRealPath(value);
    } catch {
        return path.resolve(value);
    }
};

const withCanonicalPaths = (paths: readonly string[], pathKey: (value: string) => string): readonly string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    for (const value of paths) {
        for (const candidate of [value, canonicalizePath(value)]) {
            const key = pathKey(candidate);

            if (!seen.has(key)) {
                seen.add(key);
                result.push(candidate);
            }
        }
    }

    return result;
};

const existingPaths = (paths: readonly string[]): string[] =>
    paths.filter((value) => value !== "" && fs.existsSync(value));

export { existingPaths, withCanonicalPaths };
