import type { SandboxOptions } from "./options";
import type { SandboxPathPolicy } from "./path-policy";
import fs from "node:fs";
import path from "node:path";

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

    return {
        capabilities,
        deniedPaths: pathPolicy.deniedPaths.filter(hasExistingParent),
        network,
        readonlyPaths: pathPolicy.readonlyPaths,
        readwritePaths: pathPolicy.readwritePaths
    };
};

export { createPolicies, type SandboxPolicies };
