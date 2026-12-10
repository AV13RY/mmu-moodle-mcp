import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  CONFIG_DIR,
  CREDENTIALS_FILE,
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  getMoodleBaseUrl,
} from "../config.js";

export interface StoredCredentials {
  siteUrl: string;
  token: string;
  privateToken?: string;
  updatedAt: string;
  source: "env" | "keychain" | "file";
}

function readFromKeychain(): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync(
      "security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

function writeToKeychain(token: string): boolean {
  if (process.platform !== "darwin") return false;
  try {
    execFileSync(
      "security",
      [
        "add-generic-password",
        "-U",
        "-s",
        KEYCHAIN_SERVICE,
        "-a",
        KEYCHAIN_ACCOUNT,
        "-w",
        token,
      ],
      { stdio: ["ignore", "ignore", "ignore"] }
    );
    return true;
  } catch {
    return false;
  }
}

function deleteFromKeychain(): void {
  if (process.platform !== "darwin") return;
  try {
    execFileSync(
      "security",
      ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT],
      { stdio: ["ignore", "ignore", "ignore"] }
    );
  } catch {
    // Not present; ignore
  }
}

function readFromFile(): StoredCredentials | null {
  try {
    if (!fs.existsSync(CREDENTIALS_FILE)) return null;
    const raw = fs.readFileSync(CREDENTIALS_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoredCredentials>;
    if (!parsed.token || typeof parsed.token !== "string") return null;
    return {
      siteUrl: parsed.siteUrl || getMoodleBaseUrl(),
      token: parsed.token.trim(),
      privateToken: parsed.privateToken,
      updatedAt: parsed.updatedAt || "",
      source: "file",
    };
  } catch {
    return null;
  }
}

function writeToFile(siteUrl: string, token: string, privateToken?: string): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const payload = {
    siteUrl,
    token,
    ...(privateToken ? { privateToken } : {}),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(CREDENTIALS_FILE, `${JSON.stringify(payload, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    fs.chmodSync(CREDENTIALS_FILE, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
}

export function getStoredCredentials(): StoredCredentials | null {
  const envToken = process.env.MOODLE_TOKEN?.trim();
  if (envToken) {
    return {
      siteUrl: getMoodleBaseUrl(),
      token: envToken,
      updatedAt: "",
      source: "env",
    };
  }

  const keychainToken = readFromKeychain();
  if (keychainToken) {
    return {
      siteUrl: getMoodleBaseUrl(),
      token: keychainToken,
      updatedAt: "",
      source: "keychain",
    };
  }

  return readFromFile();
}

export function saveStoredCredentials(
  token: string,
  options?: { siteUrl?: string; privateToken?: string }
): { storage: "keychain" | "file" } {
  const siteUrl = (options?.siteUrl || getMoodleBaseUrl()).replace(/\/+$/, "");
  const trimmed = token.trim();

  if (writeToKeychain(trimmed)) {
    // Remove stale plaintext file if keychain succeeded
    if (fs.existsSync(CREDENTIALS_FILE)) {
      try {
        fs.unlinkSync(CREDENTIALS_FILE);
      } catch {
        // Ignore
      }
    }
    return { storage: "keychain" };
  }

  writeToFile(siteUrl, trimmed, options?.privateToken);
  return { storage: "file" };
}

export function clearStoredCredentials(): void {
  deleteFromKeychain();
  if (fs.existsSync(CREDENTIALS_FILE)) {
    try {
      fs.unlinkSync(CREDENTIALS_FILE);
    } catch {
      // Ignore
    }
  }
  const dir = path.dirname(CREDENTIALS_FILE);
  if (fs.existsSync(dir)) {
    try {
      const files = fs.readdirSync(dir);
      if (files.length === 0) fs.rmdirSync(dir);
    } catch {
      // Ignore
    }
  }
}
