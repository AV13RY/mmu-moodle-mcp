#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { getMoodleBaseUrl } from "../config.js";
import { MoodleClient } from "../moodle/client.js";
import { parseMobileTokenUrl } from "./tokenParser.js";
import {
  clearStoredCredentials,
  getStoredCredentials,
  saveStoredCredentials,
} from "./tokenStore.js";

function parseArgs(argv: string[]): {
  token?: string;
  url?: string;
  status: boolean;
  logout: boolean;
  help: boolean;
} {
  const result: {
    token?: string;
    url?: string;
    status: boolean;
    logout: boolean;
    help: boolean;
  } = { status: false, logout: false, help: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--token" && argv[i + 1]) {
      result.token = argv[++i];
    } else if (arg === "--url" && argv[i + 1]) {
      result.url = argv[++i];
    } else if (arg === "--status") {
      result.status = true;
    } else if (arg === "--logout") {
      result.logout = true;
    } else if (arg === "--help" || arg === "-h") {
      result.help = true;
    }
  }
  return result;
}

async function verifyAndSave(
  token: string,
  siteUrl: string,
  privateToken?: string
): Promise<void> {
  const client = new MoodleClient(siteUrl);
  const info = await client.getSiteInfo(token);
  const { storage } = saveStoredCredentials(token, { siteUrl, privateToken });

  console.log("");
  console.log(`Successfully logged in to ${info.sitename}!`);
  console.log(`  User:    ${info.fullname} (${info.username}, ID ${info.userid})`);
  console.log(`  Site:    ${info.siteurl}`);
  console.log(
    `  Storage: ${storage === "keychain" ? "macOS Keychain (service: moodle-mcp-mmu)" : "~/.config/moodle-mcp/credentials.json (chmod 600)"}`
  );
  console.log("");
  console.log("You can now use the Moodle MCP tools in Cursor.");
}

async function launchBrowser(): Promise<Browser> {
  // Prefer system Chrome or Edge so Microsoft Entra SSO behaves cleanly without downloading Playwright browsers
  for (const channel of ["chrome", "msedge"] as const) {
    try {
      return await chromium.launch({
        headless: false,
        channel,
      });
    } catch {
      // Try next channel
    }
  }
  return await chromium.launch({
    headless: false,
  });
}

export async function interactiveBrowserLogin(siteUrl: string): Promise<void> {
  const passport = crypto.randomBytes(16).toString("hex");
  const launchUrl = `${siteUrl}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=${passport}&urlscheme=moodlemobile`;

  console.log("Opening browser for MMU Moodle SSO login (Microsoft + Outlook 2FA)...");
  console.log("Sign in normally and approve your Outlook/Authenticator 2FA prompt.");
  console.log("This window will close automatically as soon as the Moodle token is captured.");
  console.log("");

  const browser = await launchBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();

  const capturedUrl = await new Promise<string>((resolve, reject) => {
    let settled = false;

    const finish = (url: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      clearInterval(domPollId);
      resolve(url);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      clearInterval(domPollId);
      reject(err);
    };

    const timeoutId = setTimeout(() => {
      fail(new Error("Timed out after 5 minutes waiting for Moodle SSO login."));
    }, 5 * 60 * 1000);

    // 1. Intercept failed navigation to custom scheme moodlemobile://token=...
    page.on("requestfailed", (req) => {
      const u = req.url();
      if (u.toLowerCase().startsWith("moodlemobile://")) {
        finish(u);
      }
    });

    // 2. Also listen for frame navigation events
    page.on("framenavigated", (frame) => {
      const u = frame.url();
      if (u.toLowerCase().startsWith("moodlemobile://")) {
        finish(u);
      }
    });

    // 3. CDP network listeners catch custom-scheme redirects before Chromium drops or prompts on them
    context
      .newCDPSession(page)
      .then(async (cdp) => {
        await cdp.send("Network.enable");
        cdp.on("Network.requestWillBeSent", (evt) => {
          const reqUrl = evt.request?.url || "";
          const redirectLoc =
            evt.redirectResponse?.headers?.location ||
            evt.redirectResponse?.headers?.Location ||
            "";
          if (reqUrl.toLowerCase().startsWith("moodlemobile://")) {
            finish(reqUrl);
          } else if (String(redirectLoc).toLowerCase().startsWith("moodlemobile://")) {
            finish(String(redirectLoc));
          }
        });
        cdp.on("Network.responseReceivedExtraInfo", (evt) => {
          const loc = evt.headers?.location || evt.headers?.Location || "";
          if (String(loc).toLowerCase().startsWith("moodlemobile://")) {
            finish(String(loc));
          }
        });
      })
      .catch(() => {
        // Non-fatal; other listeners remain active
      });

    // 3b. Playwright response listener for 3xx Location headers pointing to moodlemobile://
    page.on("response", (res) => {
      const loc = res.headers()["location"] || "";
      if (loc.toLowerCase().startsWith("moodlemobile://")) {
        finish(loc);
      }
    });

    // 4. Handle cases where Moodle renders a confirmation page with an <a href="moodlemobile://token=..."> link
    const domPollId = setInterval(async () => {
      if (settled || page.isClosed()) return;
      try {
        const currentUrl = page.url();
        if (currentUrl.toLowerCase().startsWith("moodlemobile://")) {
          finish(currentUrl);
          return;
        }
        if (currentUrl.startsWith(siteUrl)) {
          const href = await page.evaluate(() => {
            const link = document.querySelector<HTMLAnchorElement>(
              'a[href^="moodlemobile://token="], a[href^="moodlemobile://"]'
            );
            if (link?.href) return link.href;
            // Some Moodle themes embed the URL in a button onclick or meta refresh
            const meta = document.querySelector<HTMLMetaElement>(
              'meta[http-equiv="refresh"]'
            );
            if (meta?.content && meta.content.includes("moodlemobile://")) {
              const m = meta.content.match(/moodlemobile:\/\/[^\s"';]+/i);
              if (m) return m[0];
            }
            return null;
          });
          if (href) {
            finish(href);
          }
        }
      } catch {
        // Ignore transient navigation errors while page is redirecting
      }
    }, 500);

    page.on("close", () => {
      fail(new Error("Browser window was closed before login completed."));
    });

    page.goto(launchUrl, { waitUntil: "domcontentloaded" }).catch((err) => {
      // Navigating directly into moodlemobile:// can reject page.goto — ignore if already captured
      if (!settled) {
        const msg = String(err);
        const match = msg.match(/moodlemobile:\/\/[^\s"']+/i);
        if (match) {
          finish(match[0]);
        }
      }
    });
  });

  await browser.close().catch(() => {});

  const parsed = parseMobileTokenUrl(capturedUrl, siteUrl, passport);
  await verifyAndSave(parsed.token, siteUrl, parsed.privateToken);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const siteUrl = getMoodleBaseUrl();

  if (args.help) {
    console.log("MMU Moodle MCP Login Helper");
    console.log("");
    console.log("Usage:");
    console.log("  npm run login                    Open browser for Microsoft SSO + Outlook 2FA login");
    console.log("  npm run login -- --status        Check whether your saved token is valid");
    console.log("  npm run login -- --token <tok>   Save a Moodle Web Service token manually");
    console.log("  npm run login -- --url <url>     Parse & save a moodlemobile://token=... URL");
    console.log("  npm run login -- --logout        Delete stored Moodle credentials");
    return;
  }

  if (args.logout) {
    clearStoredCredentials();
    console.log("Cleared stored Moodle credentials.");
    return;
  }

  if (args.status) {
    const creds = getStoredCredentials();
    if (!creds) {
      console.log("Not logged in. Run `npm run login` to authenticate.");
      process.exitCode = 1;
      return;
    }
    const client = new MoodleClient(creds.siteUrl);
    const info = await client.getSiteInfo(creds.token);
    console.log(`Authenticated as ${info.fullname} (${info.username}) on ${info.sitename}`);
    console.log(`Token source: ${creds.source}`);
    return;
  }

  if (args.token) {
    await verifyAndSave(args.token, siteUrl);
    return;
  }

  if (args.url) {
    const parsed = parseMobileTokenUrl(args.url, siteUrl);
    await verifyAndSave(parsed.token, siteUrl, parsed.privateToken);
    return;
  }

  await interactiveBrowserLogin(siteUrl);
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  main().catch((err) => {
    console.error("");
    console.error(`Login failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
