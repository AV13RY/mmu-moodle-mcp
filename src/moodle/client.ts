import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CACHE_DIR,
  MAX_FILE_BYTES,
  getMoodleBaseUrl,
} from "../config.js";
import { getStoredCredentials } from "../auth/tokenStore.js";

export interface MoodleSiteInfo {
  sitename: string;
  username: string;
  firstname: string;
  lastname: string;
  fullname: string;
  userid: number;
  siteurl: string;
  userpictureurl?: string;
  release?: string;
  version?: string;
  functions?: Array<{ name: string; version: string }>;
}

export interface DownloadedFile {
  buffer: Buffer;
  filePath: string;
  contentType: string;
  filename: string;
  fromCache: boolean;
}

export class MoodleApiError extends Error {
  readonly errorCode: string;
  readonly isAuthError: boolean;

  constructor(message: string, errorCode = "unknown") {
    super(message);
    this.name = "MoodleApiError";
    this.errorCode = errorCode;
    this.isAuthError =
      errorCode === "invalidtoken" ||
      errorCode === "accessexception" ||
      errorCode === "requireloginerror" ||
      errorCode === "tokenexpired" ||
      /invalid token/i.test(message);
  }
}

/**
 * Serializes nested objects/arrays into Moodle Web Service form-encoded bracket keys.
 * Example: { courseids: [10, 20] } -> courseids[0]=10&courseids[1]=20
 */
export function encodeMoodleParams(
  params: Record<string, unknown>
): URLSearchParams {
  const search = new URLSearchParams();

  const appendValue = (key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        appendValue(`${key}[${index}]`, item);
      });
    } else if (typeof value === "object") {
      for (const [subKey, subVal] of Object.entries(
        value as Record<string, unknown>
      )) {
        appendValue(`${key}[${subKey}]`, subVal);
      }
    } else if (typeof value === "boolean") {
      search.append(key, value ? "1" : "0");
    } else {
      search.append(key, String(value));
    }
  };

  for (const [key, value] of Object.entries(params)) {
    appendValue(key, value);
  }

  return search;
}

export class MoodleClient {
  private readonly baseUrl: string;
  private cachedSiteInfo: { token: string; data: MoodleSiteInfo } | null = null;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl || getMoodleBaseUrl()).replace(/\/+$/, "");
  }

  getSiteUrl(): string {
    return this.baseUrl;
  }

  private resolveToken(explicitToken?: string): string {
    if (explicitToken) return explicitToken;
    const creds = getStoredCredentials();
    if (!creds?.token) {
      throw new MoodleApiError(
        "Not logged in to MMU Moodle. Run `npx -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login` (or `npm run login` if cloned locally) in your terminal to sign in via Microsoft SSO + Outlook 2FA.",
        "invalidtoken"
      );
    }
    return creds.token;
  }

  async call<T>(
    wsfunction: string,
    params: Record<string, unknown> = {},
    explicitToken?: string
  ): Promise<T> {
    const token = this.resolveToken(explicitToken);
    const endpoint = `${this.baseUrl}/webservice/rest/server.php`;
    const body = encodeMoodleParams({
      wstoken: token,
      wsfunction,
      moodlewsrestformat: "json",
      ...params,
    });

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new MoodleApiError(
        `Moodle HTTP ${response.status} ${response.statusText} calling ${wsfunction}`,
        `http_${response.status}`
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new MoodleApiError(
        `Moodle returned non-JSON response for ${wsfunction}: ${text.slice(0, 200)}`,
        "invalidjson"
      );
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      ("exception" in parsed || "errorcode" in parsed)
    ) {
      const err = parsed as {
        exception?: string;
        errorcode?: string;
        message?: string;
        debuginfo?: string;
      };
      const code = err.errorcode || err.exception || "moodle_error";
      const msg = err.message || `Moodle API error (${code}) on ${wsfunction}`;
      const hint =
        code === "invalidtoken" || /invalid token/i.test(msg)
          ? " Your Moodle token has expired or is invalid. Re-run `npx -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login` (or `npm run login` if cloned locally) to sign in again."
          : "";
      throw new MoodleApiError(`${msg}${hint}`, code);
    }

    return parsed as T;
  }

  async getSiteInfo(explicitToken?: string): Promise<MoodleSiteInfo> {
    const token = this.resolveToken(explicitToken);
    if (this.cachedSiteInfo && this.cachedSiteInfo.token === token) {
      return this.cachedSiteInfo.data;
    }
    const info = await this.call<MoodleSiteInfo>(
      "core_webservice_get_site_info",
      {},
      token
    );
    this.cachedSiteInfo = { token, data: info };
    return info;
  }

  /**
   * Normalizes and downloads a Moodle pluginfile.php URL using the stored wstoken,
   * caching the file locally under ~/.cache/moodle-mcp/.
   */
  async downloadFile(
    rawFileUrl: string,
    explicitFilename?: string
  ): Promise<DownloadedFile> {
    const token = this.resolveToken();

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawFileUrl);
    } catch {
      throw new Error(`Invalid file URL: ${rawFileUrl}`);
    }

    const baseHost = new URL(this.baseUrl).host.toLowerCase();
    if (parsedUrl.host.toLowerCase() !== baseHost) {
      throw new Error(
        `Refusing to send Moodle token to non-Moodle host: ${parsedUrl.host} (expected ${baseHost})`
      );
    }

    // Ensure webservice/pluginfile.php path so wstoken query auth works
    if (
      parsedUrl.pathname.startsWith("/pluginfile.php/") &&
      !parsedUrl.pathname.startsWith("/webservice/pluginfile.php/")
    ) {
      parsedUrl.pathname = `/webservice${parsedUrl.pathname}`;
    }

    const cacheKey = crypto
      .createHash("sha256")
      .update(`${parsedUrl.origin}${parsedUrl.pathname}`)
      .digest("hex");

    const urlFilename = decodeURIComponent(
      path.basename(parsedUrl.pathname) || "file"
    );
    const filename = explicitFilename || urlFilename;
    const ext = path.extname(filename) || path.extname(urlFilename) || "";
    const cachedFilePath = path.join(CACHE_DIR, `${cacheKey}${ext}`);
    const cachedMetaPath = path.join(CACHE_DIR, `${cacheKey}.meta.json`);

    if (fs.existsSync(cachedFilePath) && fs.existsSync(cachedMetaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(cachedMetaPath, "utf8")) as {
          contentType?: string;
          filename?: string;
        };
        const buffer = fs.readFileSync(cachedFilePath);
        return {
          buffer,
          filePath: cachedFilePath,
          contentType: meta.contentType || "application/octet-stream",
          filename: meta.filename || filename,
          fromCache: true,
        };
      } catch {
        // Fall through and re-download
      }
    }

    parsedUrl.searchParams.set("token", token);

    const response = await fetch(parsedUrl.toString(), {
      method: "GET",
      redirect: "follow",
    });

    if (!response.ok) {
      throw new MoodleApiError(
        `Failed to download file (HTTP ${response.status} ${response.statusText})`,
        `http_${response.status}`
      );
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredSize = Number.parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(declaredSize) && declaredSize > MAX_FILE_BYTES) {
        throw new Error(
          `File is too large (${Math.round(declaredSize / (1024 * 1024))} MB). Max supported size is ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB.`
        );
      }
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Empty response body when downloading Moodle file.");
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_FILE_BYTES) {
          await reader.cancel();
          throw new Error(
            `File exceeded max download limit of ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB.`
          );
        }
        chunks.push(value);
      }
    }

    const buffer = Buffer.concat(chunks);
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() ||
      "application/octet-stream";

    // Guard against Moodle returning a JSON error payload instead of the file
    if (
      contentType.includes("application/json") &&
      buffer.byteLength < 4096
    ) {
      try {
        const maybeErr = JSON.parse(buffer.toString("utf8")) as {
          error?: string;
          errorcode?: string;
          message?: string;
        };
        if (maybeErr.errorcode || maybeErr.error) {
          throw new MoodleApiError(
            maybeErr.message || maybeErr.error || "Moodle file download error",
            maybeErr.errorcode || "file_error"
          );
        }
      } catch (err) {
        if (err instanceof MoodleApiError) throw err;
      }
    }

    fs.mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(cachedFilePath, buffer);
    fs.writeFileSync(
      cachedMetaPath,
      JSON.stringify({ contentType, filename, downloadedAt: new Date().toISOString() })
    );

    return {
      buffer,
      filePath: cachedFilePath,
      contentType,
      filename,
      fromCache: false,
    };
  }
}
