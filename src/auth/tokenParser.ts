import crypto from "node:crypto";

export interface ParsedMobileToken {
  signature: string;
  token: string;
  privateToken?: string;
}

/**
 * Parses a Moodle mobile launch redirect URL of the form:
 *   moodlemobile://token=<base64(md5(siteUrl + passport) + ":::" + wstoken [ + ":::" + privatetoken])>
 */
export function parseMobileTokenUrl(
  rawUrl: string,
  siteUrl: string,
  passport?: string
): ParsedMobileToken {
  const match = rawUrl.match(/token=([^&#\s]+)/i);
  if (!match || !match[1]) {
    throw new Error("Could not find 'token=' parameter in Moodle mobile redirect URL.");
  }

  const encoded = decodeURIComponent(match[1]).trim();
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const parts = decoded.split(":::");

  if (parts.length < 2 || !parts[1]) {
    throw new Error(
      "Decoded Moodle mobile token payload did not match expected '<signature>:::<wstoken>' format."
    );
  }

  const [signature, token, privateToken] = parts;

  if (passport) {
    const normalized = siteUrl.replace(/\/+$/, "");
    const candidates = [
      normalized,
      `${normalized}/`,
      normalized.replace(/^https:\/\//i, "http://"),
      `${normalized.replace(/^https:\/\//i, "http://")}/`,
    ];

    const valid = candidates.some((candidate) => {
      const expected = crypto
        .createHash("md5")
        .update(`${candidate}${passport}`)
        .digest("hex");
      return expected.toLowerCase() === signature.toLowerCase();
    });

    if (!valid) {
      throw new Error(
        "Moodle mobile token signature mismatch: passport verification failed."
      );
    }
  }

  return {
    signature,
    token: token.trim(),
    privateToken: privateToken?.trim() || undefined,
  };
}
