import type { SandboxOptions } from "./options.js";
import type { SandboxPathPolicy } from "./path-policy.js";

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
        deniedPaths: pathPolicy.deniedPaths,
        network,
        readonlyPaths: pathPolicy.readonlyPaths,
        readwritePaths: pathPolicy.readwritePaths
    };
};

export { createPolicies, type SandboxPolicies };
