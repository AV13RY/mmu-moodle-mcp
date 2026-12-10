#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMoodleBaseUrl } from "./config.js";
import { interactiveBrowserLogin } from "./auth/login.js";
import { getStoredCredentials } from "./auth/tokenStore.js";
import { MoodleClient } from "./moodle/client.js";

export const GITHUB_SPEC = "github:AV13RY/mmu-moodle-mcp";
export const MCP_SERVER_NAME = "moodle";
export const NPX_ARGS = [
  "--registry=https://registry.npmjs.org/",
  "-y",
  GITHUB_SPEC,
];

export interface ClientSetupResult {
  client: string;
  configPath: string;
  status: "configured" | "skipped" | "error";
  detail: string;
}

/**
 * Resolve the absolute path to npx next to the current Node binary so GUI apps
 * (Cursor, Claude Desktop) work even when NVM/Volta isn't loaded in their PATH.
 */
export function resolveNpxCommand(): string {
  const binDir = path.dirname(process.execPath);
  const candidate = path.join(
    binDir,
    process.platform === "win32" ? "npx.cmd" : "npx"
  );
  if (fs.existsSync(candidate)) {
    return candidate;
  }
  return process.platform === "win32" ? "npx.cmd" : "npx";
}

export function upsertJsonMcpConfig(
  rawJson: string | null,
  command: string,
  args: string[],
  includeTypeStdio = false
): string {
  const parsed: Record<string, unknown> =
    rawJson && rawJson.trim().length > 0
      ? (JSON.parse(rawJson) as Record<string, unknown>)
      : {};

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Config root is not a JSON object");
  }

  const existingServers =
    parsed.mcpServers &&
    typeof parsed.mcpServers === "object" &&
    !Array.isArray(parsed.mcpServers)
      ? (parsed.mcpServers as Record<string, unknown>)
      : {};

  const entry: Record<string, unknown> = {
    ...(includeTypeStdio ? { type: "stdio" } : {}),
    command,
    args,
  };

  parsed.mcpServers = {
    ...existingServers,
    [MCP_SERVER_NAME]: entry,
  };

  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export function upsertCodexTomlConfig(
  rawToml: string | null,
  command: string,
  args: string[]
): string {
  const quote = (s: string) => JSON.stringify(s);
  const sectionBlock = [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `command = ${quote(command)}`,
    `args = [${args.map(quote).join(", ")}]`,
  ].join("\n");

  const content = rawToml ?? "";
  // Match existing [mcp_servers.moodle] section up to the next [section] header or EOF
  const sectionRegex = new RegExp(
    `(^|\\r?\\n)\\[mcp_servers\\.${MCP_SERVER_NAME}\\][\\s\\S]*?(?=\\r?\\n\\[[^\\]]+\\]|$)`,
    "m"
  );

  if (sectionRegex.test(content)) {
    return content.replace(sectionRegex, (_match, leading: string) => {
      return `${leading}${sectionBlock}`;
    });
  }

  const trimmed = content.trimEnd();
  if (!trimmed) {
    return `${sectionBlock}\n`;
  }
  return `${trimmed}\n\n${sectionBlock}\n`;
}

function getClaudeDesktopDir(home: string): string {
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Claude");
  }
  if (process.platform === "win32") {
    const appData =
      process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Claude");
  }
  return path.join(home, ".config", "Claude");
}

function configureJsonClient(options: {
  client: string;
  detectDir?: string;
  configPath: string;
  requireExistingFile?: boolean;
  includeTypeStdio?: boolean;
  command: string;
  args: string[];
  dryRun: boolean;
}): ClientSetupResult {
  const {
    client,
    detectDir,
    configPath,
    requireExistingFile = false,
    includeTypeStdio = false,
    command,
    args,
    dryRun,
  } = options;

  const fileExists = fs.existsSync(configPath);
  if (requireExistingFile && !fileExists) {
    return {
      client,
      configPath,
      status: "skipped",
      detail: "not installed",
    };
  }
  if (detectDir && !fs.existsSync(detectDir) && !fileExists) {
    return {
      client,
      configPath,
      status: "skipped",
      detail: "not installed",
    };
  }

  try {
    const raw = fileExists ? fs.readFileSync(configPath, "utf8") : null;
    const updated = upsertJsonMcpConfig(raw, command, args, includeTypeStdio);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, updated, "utf8");
    }
    return {
      client,
      configPath,
      status: "configured",
      detail: dryRun ? "would update" : fileExists ? "updated" : "created",
    };
  } catch (err) {
    return {
      client,
      configPath,
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function configureCodexClient(options: {
  codexDir: string;
  command: string;
  args: string[];
  dryRun: boolean;
}): ClientSetupResult {
  const { codexDir, command, args, dryRun } = options;
  const configPath = path.join(codexDir, "config.toml");
  const fileExists = fs.existsSync(configPath);

  if (!fs.existsSync(codexDir) && !fileExists) {
    return {
      client: "Codex",
      configPath,
      status: "skipped",
      detail: "not installed",
    };
  }

  try {
    const raw = fileExists ? fs.readFileSync(configPath, "utf8") : null;
    const updated = upsertCodexTomlConfig(raw, command, args);
    if (!dryRun) {
      fs.mkdirSync(codexDir, { recursive: true });
      fs.writeFileSync(configPath, updated, "utf8");
    }
    return {
      client: "Codex",
      configPath,
      status: "configured",
      detail: dryRun ? "would update" : fileExists ? "updated" : "created",
    };
  } catch (err) {
    return {
      client: "Codex",
      configPath,
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function parseSetupArgs(argv: string[]): {
  noLogin: boolean;
  relogin: boolean;
  dryRun: boolean;
  help: boolean;
} {
  return {
    noLogin: argv.includes("--no-login"),
    relogin: argv.includes("--relogin"),
    dryRun: argv.includes("--dry-run"),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

async function main(): Promise<void> {
  const flags = parseSetupArgs(process.argv.slice(2));

  if (flags.help) {
    console.log("MMU Moodle MCP 1-Command Setup");
    console.log("");
    console.log("Automatically configures Cursor, Claude Desktop, Claude Code, and Codex");
    console.log("(whichever are installed) and signs you in to MMU Moodle via Outlook 2FA.");
    console.log("");
    console.log("Options:");
    console.log("  --no-login   Only configure MCP clients; skip browser login");
    console.log("  --relogin    Force a fresh MMU Moodle browser login even if already logged in");
    console.log("  --dry-run    Show which configs would be updated without writing files");
    return;
  }

  const home = os.homedir();
  const npxCmd = resolveNpxCommand();

  console.log("Setting up MMU Moodle MCP...");
  console.log("");

  const results: ClientSetupResult[] = [
    configureJsonClient({
      client: "Cursor",
      detectDir: path.join(home, ".cursor"),
      configPath: path.join(home, ".cursor", "mcp.json"),
      command: npxCmd,
      args: NPX_ARGS,
      dryRun: flags.dryRun,
    }),
    configureJsonClient({
      client: "Claude Desktop",
      detectDir: getClaudeDesktopDir(home),
      configPath: path.join(getClaudeDesktopDir(home), "claude_desktop_config.json"),
      command: npxCmd,
      args: NPX_ARGS,
      dryRun: flags.dryRun,
    }),
    configureJsonClient({
      client: "Claude Code",
      configPath: path.join(home, ".claude.json"),
      requireExistingFile: true,
      includeTypeStdio: true,
      command: npxCmd,
      args: NPX_ARGS,
      dryRun: flags.dryRun,
    }),
    configureCodexClient({
      codexDir: path.join(home, ".codex"),
      command: npxCmd,
      args: NPX_ARGS,
      dryRun: flags.dryRun,
    }),
  ];

  for (const r of results) {
    if (r.status === "configured") {
      console.log(`  [OK]      ${r.client} (${r.detail}): ${r.configPath}`);
    } else if (r.status === "skipped") {
      console.log(`  [SKIP]    ${r.client}: ${r.detail}`);
    } else {
      console.log(`  [ERROR]   ${r.client}: ${r.detail} (${r.configPath})`);
    }
  }

  const configuredCount = results.filter((r) => r.status === "configured").length;
  if (configuredCount === 0) {
    console.log("");
    console.log(
      "No Cursor, Claude, or Codex config folders were found on this machine."
    );
    console.log(
      "Open Cursor / Claude / Codex at least once, then re-run this setup command."
    );
  }

  if (flags.dryRun) {
    console.log("");
    console.log("Dry run complete — no files were modified.");
    return;
  }

  if (!flags.noLogin) {
    console.log("");
    const siteUrl = getMoodleBaseUrl();
    let alreadyAuthed = false;

    if (!flags.relogin) {
      const creds = getStoredCredentials();
      if (creds?.token) {
        try {
          const client = new MoodleClient(creds.siteUrl);
          const info = await client.getSiteInfo(creds.token);
          console.log(
            `Already logged in to ${info.sitename} as ${info.fullname} (${info.username}).`
          );
          console.log("Run again with --relogin if you want to refresh your token.");
          alreadyAuthed = true;
        } catch {
          // Saved token expired; proceed with browser login
        }
      }
    }

    if (!alreadyAuthed) {
      await interactiveBrowserLogin(siteUrl);
    }
  }

  console.log("");
  console.log("Setup complete! Next steps:");
  console.log("  1. Restart or reload MCP servers in Cursor / Claude / Codex.");
  console.log('  2. Try asking: "What are my upcoming Moodle deadlines?"');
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
    console.error(`Setup failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
