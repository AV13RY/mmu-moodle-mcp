# MMU Moodle MCP

Connect **Cursor**, **Claude Desktop**, **Claude Code**, or **Codex** to your **Manchester Metropolitan University Moodle** (`moodle.mmu.ac.uk`) so AI can read your courses, assignment deadlines, briefs, announcements, and lecture slides.

Read-only by design — AI cannot submit or change anything on Moodle.

## Requirements

- **Node.js 20+**
- **Google Chrome** or **Microsoft Edge** (used once for Microsoft SSO + Outlook 2FA)

## 1-Command Setup

Run this in your terminal:

```bash
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-setup
```

This single command:
1. Detects whichever of **Cursor**, **Claude Desktop**, **Claude Code**, and **Codex** you have installed and adds the `moodle` MCP server to their config files (preserving your existing MCP servers).
2. Opens a browser window for you to sign in to MMU Moodle with **Microsoft SSO + Outlook 2FA** once, then saves your personal token locally (macOS Keychain on Mac, or `chmod 600 ~/.config/moodle-mcp/credentials.json` on Windows/Linux).

After it finishes:
1. **Restart** (or reload MCP servers in) Cursor, Claude, or Codex.
2. Ask something like:
   - *"What are my upcoming Moodle deadlines?"*
   - *"List my current MMU courses."*
   - *"Find and summarise the Assignment 2 brief for ITPM."*

## Useful Commands

```bash
# Re-authenticate if your Moodle token ever expires
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login

# Check login status
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login --status

# Log out and delete your saved token
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-login --logout

# Re-run client config setup without opening the browser
npx --registry=https://registry.npmjs.org/ -y -p github:AV13RY/mmu-moodle-mcp moodle-mcp-setup --no-login
```

## Available Tools

| Tool | What it does |
| --- | --- |
| `moodle_whoami` | Check login status and MMU profile |
| `moodle_list_courses` | List enrolled units |
| `moodle_get_course_contents` | Browse sections, slides, briefs, and downloadable files |
| `moodle_get_upcoming_deadlines` | Fetch upcoming coursework deadlines |
| `moodle_list_assignments` | List assignments, briefs, attachments, and submission status |
| `moodle_get_grades` | Fetch course grade items and feedback (where enabled) |
| `moodle_list_forums` / `moodle_get_forum_discussions` | Read course announcements and forum threads |
| `moodle_get_page_content` | Read Moodle Page resources |
| `moodle_read_file` | Download, cache, and extract text from PDF, DOCX, PPTX, HTML, and text files |

## Privacy

- Everyone logs in with their own MMU account.
- Your token never leaves your machine except to authenticate requests directly to `https://moodle.mmu.ac.uk`.
