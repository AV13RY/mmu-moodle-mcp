#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MoodleClient } from "./moodle/client.js";
import { registerAssignmentTools } from "./tools/assignments.js";
import { registerCourseTools } from "./tools/courses.js";
import { registerFileTools } from "./tools/files.js";
import { registerForumTools } from "./tools/forums.js";

async function main(): Promise<void> {
  const client = new MoodleClient();
  const server = new McpServer({
    name: "mmu-moodle-mcp",
    version: "1.0.0",
  });

  registerCourseTools(server, client);
  registerAssignmentTools(server, client);
  registerForumTools(server, client);
  registerFileTools(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // Ignore shutdown error
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Fatal error starting MMU Moodle MCP server:", err);
  process.exit(1);
});
