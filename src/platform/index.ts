import type { Platform } from "./types";
import { linuxPlatform } from "./linux";
import { windowsPlatform } from "./windows";

const isSupportedPlatform = process.platform === "win32" || process.platform === "linux";

const platform: Platform = process.platform === "win32" ? windowsPlatform : linuxPlatform;

export { isSupportedPlatform, platform };
