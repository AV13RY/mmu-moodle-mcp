import path from "node:path";
import { convert as htmlToText } from "html-to-text";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import { DEFAULT_MAX_CHARS } from "../config.js";

export function htmlToReadableText(html?: string | null): string {
  if (!html) return "";
  const cleaned = htmlToText(html, {
    wordwrap: false,
    selectors: [
      { selector: "a", options: { ignoreHref: false } },
      { selector: "img", format: "skip" },
    ],
  });
  return cleaned.replace(/\n{3,}/g, "\n\n").trim();
}

export function formatUnixTime(ts?: number | null): string | null {
  if (!ts || ts <= 0) return null;
  const date = new Date(ts * 1000);
  if (Number.isNaN(date.getTime())) return null;
  const uk = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Europe/London",
  }).format(date);
  return `${date.toISOString()} (${uk} UK)`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num: string) =>
      String.fromCodePoint(Number.parseInt(num, 10))
    )
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    );
}

function extractDrawingMlText(xml: string): string {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];
  for (const pXml of pMatches) {
    const runs: string[] = [];
    const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRegex.exec(pXml)) !== null) {
      runs.push(decodeXmlEntities(m[1]));
    }
    const line = runs.join("").trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join("\n");
}

export async function extractPptxText(
  buffer: Buffer
): Promise<{ text: string; slideCount: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      return na - nb;
    });

  const sections: string[] = [];
  for (const slidePath of slidePaths) {
    const num = slidePath.match(/slide(\d+)\.xml/i)?.[1] || "?";
    const xml = await zip.files[slidePath].async("string");
    const slideBody = extractDrawingMlText(xml);

    const notesPath = `ppt/notesSlides/notesSlide${num}.xml`;
    let notesBody = "";
    if (zip.files[notesPath]) {
      const notesXml = await zip.files[notesPath].async("string");
      notesBody = extractDrawingMlText(notesXml);
    }

    const parts = [`--- Slide ${num} ---`];
    if (slideBody) parts.push(slideBody);
    if (notesBody) parts.push(`[Speaker Notes]\n${notesBody}`);
    sections.push(parts.join("\n"));
  }

  return {
    text: sections.join("\n\n"),
    slideCount: slidePaths.length,
  };
}

const PLAIN_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".tsv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".java",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".sql",
  ".sh",
  ".r",
  ".tex",
  ".css",
  ".scss",
]);

export interface ExtractedDocument {
  text: string;
  format: string;
  metadata?: Record<string, unknown>;
}

export async function extractTextFromFile(
  buffer: Buffer,
  filename: string,
  contentType: string
): Promise<ExtractedDocument> {
  const ext = path.extname(filename).toLowerCase();
  const mime = contentType.toLowerCase();

  if (ext === ".pdf" || mime === "application/pdf") {
    const result = await extractPdfText(new Uint8Array(buffer), {
      mergePages: false,
    });
    const pages = Array.isArray(result.text) ? result.text : [String(result.text)];
    const formatted = pages
      .map((pageText, idx) => `--- Page ${idx + 1} ---\n${pageText.trim()}`)
      .join("\n\n");
    return {
      text: formatted,
      format: "pdf",
      metadata: { totalPages: result.totalPages },
    };
  }

  if (
    ext === ".docx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return {
      text: result.value.trim(),
      format: "docx",
    };
  }

  if (
    ext === ".pptx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    const result = await extractPptxText(buffer);
    return {
      text: result.text,
      format: "pptx",
      metadata: { slideCount: result.slideCount },
    };
  }

  if (ext === ".html" || ext === ".htm" || mime === "text/html") {
    return {
      text: htmlToReadableText(buffer.toString("utf8")),
      format: "html",
    };
  }

  if (
    PLAIN_TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml"
  ) {
    return {
      text: buffer.toString("utf8"),
      format: ext ? ext.slice(1) : "text",
    };
  }

  return {
    text: "",
    format: "unsupported",
    metadata: {
      note: `Unsupported binary file type (${ext || mime}). File was downloaded to local cache.`,
    },
  };
}

export interface PaginatedText {
  text: string;
  offset: number;
  returnedChars: number;
  totalChars: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export function paginateText(
  fullText: string,
  offset = 0,
  maxChars = DEFAULT_MAX_CHARS
): PaginatedText {
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.max(100, Math.min(200_000, Math.floor(maxChars)));
  const slice = fullText.slice(safeOffset, safeOffset + safeLimit);
  const nextPos = safeOffset + slice.length;
  const hasMore = nextPos < fullText.length;

  return {
    text: slice,
    offset: safeOffset,
    returnedChars: slice.length,
    totalChars: fullText.length,
    hasMore,
    nextOffset: hasMore ? nextPos : null,
  };
}
