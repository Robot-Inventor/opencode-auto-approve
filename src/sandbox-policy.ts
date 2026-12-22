import type { SandboxOptions } from "./options";
import type { SandboxPathPolicy } from "./path-policy";
import fs from "node:fs";
import path from "node:path";
import { platform } from "./platform";

interface NetworkPolicy {
    egress: {
        default: "allow" | "deny";
    };
    ingress: {
        default: "deny";
    };
}

interface SandboxPolicies {
    capabilities: string[];
    deniedPaths: string[];
    network: NetworkPolicy;
    readonlyPaths: string[];
    readwritePaths: string[];
}

const hasExistingParent = (value: string): boolean =>
    fs.statSync(path.dirname(path.resolve(value)), { throwIfNoEntry: false })?.isDirectory() === true;

const createPolicies = (pathPolicy: SandboxPathPolicy, options: SandboxOptions): SandboxPolicies => {
    const allowNetwork = options.network === "allow";
    const keepMissing = platform.sandbox.allowMissingFilesystemPaths;
    const selectPaths = (paths: string[], predicate: (value: string) => boolean): string[] =>
        keepMissing ? paths.filter(predicate) : paths.filter((value) => fs.existsSync(value));

    return {
        capabilities: allowNetwork ? ["internetClient"] : [],
        deniedPaths: selectPaths(pathPolicy.deniedPaths, hasExistingParent),
        network: {
            egress: {
                default: allowNetwork ? "allow" : "deny"
            },
            ingress: {
                default: "deny"
            }
        },
        readonlyPaths: selectPaths(pathPolicy.readonlyPaths, () => true),
        readwritePaths: selectPaths(pathPolicy.readwritePaths, () => true)
    };
};

export { createPolicies, type SandboxPolicies };
