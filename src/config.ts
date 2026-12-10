import os from "node:os";
import path from "node:path";

export const DEFAULT_MOODLE_URL = "https://moodle.mmu.ac.uk";

export function getMoodleBaseUrl(): string {
  const raw = process.env.MOODLE_URL?.trim() || DEFAULT_MOODLE_URL;
  return raw.replace(/\/+$/, "");
}

export const CONFIG_DIR = path.join(os.homedir(), ".config", "moodle-mcp");
export const CREDENTIALS_FILE = path.join(CONFIG_DIR, "credentials.json");
export const CACHE_DIR = path.join(os.homedir(), ".cache", "moodle-mcp");

export const KEYCHAIN_SERVICE = "moodle-mcp-mmu";
export const KEYCHAIN_ACCOUNT = "wstoken";

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const DEFAULT_MAX_CHARS = 30_000;
