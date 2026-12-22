import path from "node:path";
import { platform } from "./platform";
import { resolveRealPath } from "./real-path";

const relativeWithin = (parent: string, target: string): string | null => {
    const relative = path.relative(
        platform.paths.pathKey(path.resolve(parent)),
        platform.paths.pathKey(path.resolve(target))
    );

    const isOutside = relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

    return isOutside ? null : relative;
};

const isPathWithin = (parent: string, target: string): boolean => relativeWithin(parent, target) !== null;

export { isPathWithin, relativeWithin, resolveRealPath };
