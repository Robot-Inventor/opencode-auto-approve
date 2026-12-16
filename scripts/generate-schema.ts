import fs from "node:fs";
import { sandboxOptionsSchema } from "../src/options.js";

const JSON_INDENT = 4;
const schemaPath = new URL("../config.schema.json", import.meta.url);

fs.writeFileSync(schemaPath, `${JSON.stringify(sandboxOptionsSchema.toJsonSchema(), null, JSON_INDENT)}\n`, "utf8");
