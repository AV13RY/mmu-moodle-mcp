import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { parseMobileTokenUrl } from "../src/auth/tokenParser.js";
import { encodeMoodleParams } from "../src/moodle/client.js";
import {
  extractPptxText,
  extractTextFromFile,
  formatUnixTime,
  htmlToReadableText,
  paginateText,
} from "../src/moodle/parsers.js";
import { upsertCodexTomlConfig, upsertJsonMcpConfig } from "../src/setup.js";

describe("parseMobileTokenUrl", () => {
  const siteUrl = "https://moodle.mmu.ac.uk";
  const passport = "abc123passport";

  it("decodes and verifies valid moodlemobile://token URL with private token", () => {
    const sig = crypto
      .createHash("md5")
      .update(`${siteUrl}${passport}`)
      .digest("hex");
    const payload = Buffer.from(`${sig}:::my_ws_token_123:::my_priv_456`, "utf8").toString(
      "base64"
    );
    const url = `moodlemobile://token=${encodeURIComponent(payload)}`;

    const parsed = parseMobileTokenUrl(url, siteUrl, passport);
    assert.equal(parsed.token, "my_ws_token_123");
    assert.equal(parsed.privateToken, "my_priv_456");
    assert.equal(parsed.signature, sig);
  });

  it("rejects mismatched passport signatures", () => {
    const sig = crypto.createHash("md5").update("wrong").digest("hex");
    const payload = Buffer.from(`${sig}:::my_ws_token_123`, "utf8").toString("base64");
    const url = `moodlemobile://token=${payload}`;

    assert.throws(
      () => parseMobileTokenUrl(url, siteUrl, passport),
      /signature mismatch/i
    );
  });

  it("rejects URL without token parameter", () => {
    assert.throws(
      () => parseMobileTokenUrl("moodlemobile://invalid", siteUrl),
      /Could not find 'token='/
    );
  });
});

describe("encodeMoodleParams", () => {
  it("encodes arrays, nested objects, booleans, and omits nullish values", () => {
    const encoded = encodeMoodleParams({
      wstoken: "tok",
      courseids: [101, 202],
      criteria: [{ key: "email", value: "s@mmu.ac.uk" }],
      includenotenrolledcourses: false,
      active: true,
      skipNull: null,
      skipUndef: undefined,
    });

    assert.equal(encoded.get("wstoken"), "tok");
    assert.equal(encoded.get("courseids[0]"), "101");
    assert.equal(encoded.get("courseids[1]"), "202");
    assert.equal(encoded.get("criteria[0][key]"), "email");
    assert.equal(encoded.get("criteria[0][value]"), "s@mmu.ac.uk");
    assert.equal(encoded.get("includenotenrolledcourses"), "0");
    assert.equal(encoded.get("active"), "1");
    assert.equal(encoded.get("skipNull"), null);
    assert.equal(encoded.get("skipUndef"), null);
  });
});

describe("parsers", () => {
  it("converts Moodle HTML to clean readable text", () => {
    const out = htmlToReadableText(
      "<h2>Brief</h2><p>Submit your <strong>report</strong> &amp; code.</p>"
    );
    assert.match(out, /BRIEF/i);
    assert.match(out, /Submit your report & code\./);
  });

  it("formats unix timestamps and returns null for 0/empty", () => {
    assert.equal(formatUnixTime(0), null);
    assert.equal(formatUnixTime(undefined), null);
    const formatted = formatUnixTime(1766073600);
    assert.ok(formatted && formatted.includes("2025-12-18"));
  });

  it("extracts slides and speaker notes from PPTX archives", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/slides/slide1.xml",
      `<p:sld><a:p><a:r><a:t>Week 1: Algorithms &amp; Complexity</a:t></a:r></a:p></p:sld>`
    );
    zip.file(
      "ppt/slides/slide2.xml",
      `<p:sld><a:p><a:r><a:t>Big-O Notation</a:t></a:r></a:p></p:sld>`
    );
    zip.file(
      "ppt/notesSlides/notesSlide1.xml",
      `<p:notes><a:p><a:r><a:t>Remember assignment due Friday</a:t></a:r></a:p></p:notes>`
    );
    const buf = await zip.generateAsync({ type: "nodebuffer" });

    const res = await extractPptxText(buf);
    assert.equal(res.slideCount, 2);
    assert.match(res.text, /--- Slide 1 ---/);
    assert.match(res.text, /Week 1: Algorithms & Complexity/);
    assert.match(res.text, /\[Speaker Notes\]/);
    assert.match(res.text, /Remember assignment due Friday/);
    assert.match(res.text, /--- Slide 2 ---/);
    assert.match(res.text, /Big-O Notation/);
  });

  it("extracts plain text and paginates cleanly", async () => {
    const content = "A".repeat(250);
    const doc = await extractTextFromFile(
      Buffer.from(content, "utf8"),
      "notes.md",
      "text/markdown"
    );
    assert.equal(doc.format, "md");
    assert.equal(doc.text.length, 250);

    const p1 = paginateText(doc.text, 0, 100);
    assert.equal(p1.returnedChars, 100);
    assert.equal(p1.hasMore, true);
    assert.equal(p1.nextOffset, 100);

    const p3 = paginateText(doc.text, 200, 100);
    assert.equal(p3.returnedChars, 50);
    assert.equal(p3.hasMore, false);
    assert.equal(p3.nextOffset, null);
  });
});

describe("setup config updaters", () => {
  it("preserves existing MCP servers when upserting JSON config", () => {
    const existing = JSON.stringify({
      theme: "dark",
      mcpServers: {
        other: { command: "echo", args: ["hi"] },
      },
    });
    const updated = JSON.parse(
      upsertJsonMcpConfig(existing, "/usr/local/bin/npx", ["-y", "github:AV13RY/mmu-moodle-mcp"])
    );
    assert.equal(updated.theme, "dark");
    assert.deepEqual(updated.mcpServers.other, { command: "echo", args: ["hi"] });
    assert.deepEqual(updated.mcpServers.moodle, {
      command: "/usr/local/bin/npx",
      args: ["-y", "github:AV13RY/mmu-moodle-mcp"],
    });
  });

  it("appends and updates [mcp_servers.moodle] in Codex TOML without clobbering other sections", () => {
    const base = `model = "o3"\n\n[mcp_servers.other]\ncommand = "foo"\nargs = ["bar"]\n`;
    const added = upsertCodexTomlConfig(base, "/bin/npx", ["-y", "github:AV13RY/mmu-moodle-mcp"]);
    assert.match(added, /\[mcp_servers\.other\]/);
    assert.match(added, /\[mcp_servers\.moodle\]\ncommand = "\/bin\/npx"/);

    const replaced = upsertCodexTomlConfig(added, "/opt/npx", ["-y", "github:AV13RY/mmu-moodle-mcp"]);
    assert.equal((replaced.match(/\[mcp_servers\.moodle\]/g) || []).length, 1);
    assert.match(replaced, /command = "\/opt\/npx"/);
    assert.match(replaced, /\[mcp_servers\.other\]/);
  });
});
