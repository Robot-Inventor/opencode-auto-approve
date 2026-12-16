import { describe, expect, test } from "vitest";
import { parseSandboxOptions } from "./options.js";

describe("parseSandboxOptions", () => {
    test("uses restrictive defaults when sandbox options are omitted", () => {
        expect(parseSandboxOptions({})).toEqual({
            network: "deny",
            onUnpermittedPath: "deny",
            readonlyPaths: [],
            readwritePaths: []
        });
    });

    test("reads network and additional paths", () => {
        expect(
            parseSandboxOptions({
                sandbox: {
                    network: "allow",
                    onUnpermittedPath: "ask",
                    readonlyPaths: ["readonly"],
                    readwritePaths: ["write"]
                }
            })
        ).toEqual({
            network: "allow",
            onUnpermittedPath: "ask",
            readonlyPaths: ["readonly"],
            readwritePaths: ["write"]
        });
    });

    test("rejects an invalid sandbox option shape", () => {
        expect(() =>
            parseSandboxOptions({
                sandbox: "invalid"
            })
        ).toThrow("sandbox must be an object");
    });

    test("rejects an invalid network mode", () => {
        expect(() =>
            parseSandboxOptions({
                sandbox: {
                    network: "invalid"
                }
            })
        ).toThrow('sandbox.network must be "allow" or "deny"');
    });

    test("rejects an invalid onUnpermittedPath mode", () => {
        expect(() =>
            parseSandboxOptions({
                sandbox: {
                    onUnpermittedPath: "invalid"
                }
            })
        ).toThrow('sandbox.onUnpermittedPath must be "allow", "ask" or "deny"');
    });

    test("rejects non-string path entries", () => {
        expect(() =>
            parseSandboxOptions({
                sandbox: {
                    readwritePaths: ["valid", true]
                }
            })
        ).toThrow("sandbox.readwritePaths[1] must be a string");
    });

    test("rejects unknown option keys", () => {
        expect(() =>
            parseSandboxOptions({
                sandbox: {
                    readWritePaths: ["typo"]
                }
            })
        ).toThrow("sandbox.readWritePaths must be removed");
    });
});
