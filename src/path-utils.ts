import path from "node:path";
import { platform } from "./platform";
import { resolveRealPath } from "./real-path";

const isPathWithin = (parent: string, target: string): boolean => {
    const relative = path.relative(
        platform.paths.pathKey(path.resolve(parent)),
        platform.paths.pathKey(path.resolve(target))
    );

    return (
        relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    );
};

export { isPathWithin, resolveRealPath };
