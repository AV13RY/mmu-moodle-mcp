import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DEFAULT_MAX_CHARS } from "../config.js";
import type { MoodleClient } from "../moodle/client.js";
import { extractTextFromFile, paginateText } from "../moodle/parsers.js";
import {
  READ_ONLY_ANNOTATIONS,
  errorToolResult,
  jsonToolResult,
} from "./helpers.js";

export function registerFileTools(server: McpServer, client: MoodleClient): void {
  server.registerTool(
    "moodle_read_file",
    {
      title: "Download & Read Moodle File",
      description:
        "Download an authenticated Moodle file (from moodle_get_course_contents or moodle_list_assignments) and extract readable text from PDF, DOCX, PPTX slides, HTML, or plain text/code files. Uses local disk caching and supports pagination for large documents.",
      inputSchema: {
        fileUrl: z
          .string()
          .url()
          .describe(
            "Moodle pluginfile.php URL returned by moodle_get_course_contents or moodle_list_assignments."
          ),
        filename: z
          .string()
          .optional()
          .describe("Optional filename hint (helps detect file format if URL omits extension)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Character offset for paginating long documents. Defaults to 0."),
        maxChars: z
          .number()
          .int()
          .min(500)
          .max(150_000)
          .optional()
          .describe(
            `Maximum characters to return per call. Defaults to ${DEFAULT_MAX_CHARS}.`
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ fileUrl, filename, offset = 0, maxChars = DEFAULT_MAX_CHARS }) => {
      try {
        const downloaded = await client.downloadFile(fileUrl, filename);
        const extracted = await extractTextFromFile(
          downloaded.buffer,
          downloaded.filename,
          downloaded.contentType
        );
        const page = paginateText(extracted.text, offset, maxChars);

        return jsonToolResult({
          filename: downloaded.filename,
          contentType: downloaded.contentType,
          format: extracted.format,
          sizeBytes: downloaded.buffer.byteLength,
          fromCache: downloaded.fromCache,
          cachedPath: downloaded.filePath,
          ...(extracted.metadata ? { metadata: extracted.metadata } : {}),
          pagination: {
            offset: page.offset,
            returnedChars: page.returnedChars,
            totalChars: page.totalChars,
            hasMore: page.hasMore,
            nextOffset: page.nextOffset,
          },
          text: page.text,
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );
}
