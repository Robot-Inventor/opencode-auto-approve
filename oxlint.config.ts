import { oxlintConfig } from "@robot-inventor/oxlint-config";

export default {
    ...oxlintConfig,
    overrides: [
        {
            files: ["**/*.test.ts"],
            rules: {
                "import-js/no-unresolved": "off"
            }
        }
    ]
};
