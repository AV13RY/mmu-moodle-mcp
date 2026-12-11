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

If that doesn't work you can clone this repo, then run it locally:

```bash
git clone https://github.com/AV13RY/mmu-moodle-mcp.git

cd mmu-moodle-mcp

npm install

npm run setup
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

# Local, needs to be cloned and node_modules installed
# does what it says on the tin :)

npm run login 

npm run login-status

npm run logout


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

## Example Prompts

### Organise a module's Moodle files into a clean folder structure

```text
Use my Moodle MCP to go through my [MODULE NAME] unit and sync all lecture slides, seminar materials, additional reading PDFs, and assignment briefs/guidance into [PATH TO YOUR UNI FOLDER].

Organise everything cleanly into:
- LECTURES/WEEK 1, WEEK 2, ... (with an Additional Resources subfolder for extra reading PDFs)
- EXTRA ASSIGNMENT GUIDANCE/ (briefs, case studies, marking rubrics, and example reports)

Check what I already have first so you don't duplicate files or overwrite any of my existing notes or assignment drafts, and give me a summary of what was added.
```
<img width="1480" height="608" alt="image" src="https://github.com/user-attachments/assets/33dd12a8-af0e-4872-8eec-5741f318f0a7" />


### Set up a weekly Cursor Automation (Mondays at 9:00 AM)

```text
Create a Cursor Automation that runs every Monday at 9:00 AM (Europe/London).

Each run should use my Moodle MCP to:
1. Check all of my in-progress MMU courses for newly uploaded lecture slides, seminar slides, reading PDFs, or assignment resources.
2. Download any new files that aren't already in [PATH TO YOUR UNI FOLDER] into the matching module's LECTURES/WEEK N folder.
3. Summarise what was downloaded, any new course announcements from the past week, and my upcoming deadlines for the next 14 days.
```
