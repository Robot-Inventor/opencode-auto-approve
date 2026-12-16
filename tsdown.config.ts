import { defineConfig } from "tsdown";
import { precompile } from "@ark/aot/unplugin";

const ARKTYPE_PACKAGE = /^arktype(?:\/|$)/u;

export default defineConfig({
    deps: {
        alwaysBundle: [ARKTYPE_PACKAGE],
        dts: {
            alwaysBundle: []
        },
        neverBundle: true,
        onlyBundle: [ARKTYPE_PACKAGE]
    },
    dts: true,
    entry: "src/index.ts",
    fixedExtension: false,
    platform: "node",
    plugins: [precompile.rolldown()]
});
