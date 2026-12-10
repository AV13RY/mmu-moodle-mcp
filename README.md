# MMU Moodle MCP Server

A local read-only [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for **Manchester Metropolitan University Moodle** (`https://moodle.mmu.ac.uk/`).

It uses a one-time browser login (Microsoft SSO + Outlook Authenticator 2FA) to capture a long-lived Moodle Mobile Web Service token (`wstoken`), then talks directly to Moodle's official REST API so AI assistants like Cursor can inspect your courses, deadlines, assignments, announcements, and lecture files.

## Prerequisites

- **Node.js 20+**
- **Google Chrome** or **Microsoft Edge** installed (used once during SSO login)

## Quick Start (Run Directly from GitHub via `npx`)

### 1. One-time MMU login (Outlook 2FA)

Run this once in your terminal:

```bash
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login
```

A browser window will open to MMU's Microsoft SSO login page. Sign in and approve your Outlook 2FA prompt. Once authenticated, the window closes automatically and saves your token locally:
- **macOS:** stored in macOS Keychain (`moodle-mcp-mmu`)
- **Windows / Linux:** stored in `~/.config/moodle-mcp/credentials.json` (`chmod 600`)

### 2. Add to Cursor (`~/.cursor/mcp.json`)

Add the `"moodle"` entry to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "moodle": {
      "command": "npx",
      "args": [
        "--registry=https://registry.npmjs.org/",
        "-y",
        "github:AV13RY/mmu-moodle-mcp"
      ]
    }
  }
}
```

> **Tip (NVM users on macOS):** If Cursor can't find `npx`, replace `"command": "npx"` with the full path from `which npx` (for example `/Users/<you>/.nvm/versions/node/v20.x.x/bin/npx`).

Restart or reload MCP servers in Cursor (Settings -> MCP).

---

## Alternative: Local Clone (Fastest Startup)

```bash
git clone https://github.com/AV13RY/mmu-moodle-mcp.git
cd mmu-moodle-mcp
npm install
npm run login
```

Then point `~/.cursor/mcp.json` at the built server:

```json
{
  "mcpServers": {
    "moodle": {
      "command": "node",
      "args": ["/path/to/mmu-moodle-mcp/dist/index.js"]
    }
  }
}
```

---

## Login Helper Commands

```bash
# Interactive Microsoft SSO + Outlook 2FA login
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login

# Check if your saved token is valid
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login --status

# Log out and delete your local token
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login --logout

# Manual token fallback (if you already copied a token from Moodle Preferences -> Security keys)
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login --token <wstoken>
```

---

## Available MCP Tools (Read-Only)

- `moodle_whoami` — Verify authentication and show your MMU user profile
- `moodle_list_courses` — List enrolled units (filter by `all`, `inprogress`, `past`, `future`, `favourites`, or keyword)
- `moodle_get_course_contents` — Browse sections, lecture slides, seminar materials, coursework links, and downloadable files
- `moodle_get_page_content` — Read Moodle Page resources
- `moodle_get_upcoming_deadlines` — Fetch upcoming coursework deadlines and calendar events
- `moodle_list_assignments` — List Moodle assignments, due dates, briefs, attachments, and optional submission status
- `moodle_get_grades` — Fetch course grade items and tutor feedback (where permitted by Moodle)
- `moodle_list_forums` & `moodle_get_forum_discussions` — Read course announcements and forum threads
- `moodle_read_file` — Download, cache (`~/.cache/moodle-mcp/`), and extract text from PDFs, DOCX, PPTX slides + speaker notes, HTML, and text/code files

## Privacy & Security

- Every student signs in with their own MMU account; tokens are stored locally on your own machine and are never sent anywhere except `https://moodle.mmu.ac.uk`.
- All MCP tools are strictly read-only — AI cannot submit work or modify anything on Moodle.
