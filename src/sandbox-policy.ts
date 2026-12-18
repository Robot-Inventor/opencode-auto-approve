import type { SandboxOptions } from "./options";
import type { SandboxPathPolicy } from "./path-policy";
import fs from "node:fs";
import path from "node:path";
import { platform } from "./platform";

type NetworkPolicy =
    | {
          egress: {
              default: "allow";
          };
          ingress: {
              default: "deny";
          };
      }
    | {
          egress: {
              default: "deny";
          };
          ingress: {
              default: "deny";
          };
      };

interface SandboxPolicies {
    capabilities: string[];
    deniedPaths: string[];
    network: NetworkPolicy;
    readonlyPaths: string[];
    readwritePaths: string[];
}

const hasExistingParent = (value: string): boolean =>
    fs.statSync(path.dirname(path.resolve(value)), { throwIfNoEntry: false })?.isDirectory() === true;

const selectPaths = (paths: string[], predicate: (value: string) => boolean, keepMissing: boolean): string[] =>
    keepMissing ? paths.filter(predicate) : paths.filter((value) => fs.existsSync(value));

const createPolicies = (pathPolicy: SandboxPathPolicy, options: SandboxOptions): SandboxPolicies => {
    const capabilities = options.network === "allow" ? ["internetClient"] : [];
    const network: NetworkPolicy =
        options.network === "allow"
            ? {
                  egress: {
                      default: "allow"
                  },
                  ingress: {
                      default: "deny"
                  }
              }
            : {
                  egress: {
                      default: "deny"
                  },
                  ingress: {
                      default: "deny"
                  }
              };

    const keepMissing = platform.sandbox.allowMissingFilesystemPaths;

    return {
        capabilities,
        deniedPaths: selectPaths(pathPolicy.deniedPaths, hasExistingParent, keepMissing),
        network,
        readonlyPaths: selectPaths(pathPolicy.readonlyPaths, () => true, keepMissing),
        readwritePaths: selectPaths(pathPolicy.readwritePaths, () => true, keepMissing)
    };
};

export { createPolicies, type SandboxPolicies };
