import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MoodleClient } from "../moodle/client.js";
import { formatUnixTime, htmlToReadableText } from "../moodle/parsers.js";
import {
  READ_ONLY_ANNOTATIONS,
  errorToolResult,
  jsonToolResult,
} from "./helpers.js";

interface RawForum {
  id: number;
  cmid: number;
  course: number;
  name: string;
  type: string;
  intro?: string;
  numdiscussions?: number;
}

interface RawDiscussion {
  id: number;
  discussion: number;
  name: string;
  subject?: string;
  message?: string;
  userfullname?: string;
  created?: number;
  timemodified?: number;
  numreplies?: number;
  pinned?: boolean;
}

interface RawPost {
  id: number;
  subject?: string;
  message?: string;
  author?: { fullname?: string };
  timecreated?: number;
}

export function registerForumTools(server: McpServer, client: MoodleClient): void {
  server.registerTool(
    "moodle_list_forums",
    {
      title: "List Moodle Forums & Announcements",
      description:
        "List all announcements and discussion forums in a Moodle course.",
      inputSchema: {
        courseId: z
          .number()
          .int()
          .positive()
          .describe("Numeric Moodle course ID from moodle_list_courses."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ courseId }) => {
      try {
        const forums = await client.call<RawForum[]>(
          "mod_forum_get_forums_by_courses",
          { courseids: [courseId] }
        );
        return jsonToolResult({
          courseId,
          count: forums.length,
          forums: forums.map((f) => ({
            id: f.id,
            cmid: f.cmid,
            name: f.name,
            type: f.type,
            description: htmlToReadableText(f.intro) || undefined,
            discussionCount: f.numdiscussions,
            url: `${client.getSiteUrl()}/mod/forum/view.php?id=${f.cmid}`,
          })),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_get_forum_discussions",
    {
      title: "Get Moodle Forum Discussions",
      description:
        "Fetch recent announcements or forum threads (and optionally replies) for a given Moodle forum ID.",
      inputSchema: {
        forumId: z
          .number()
          .int()
          .positive()
          .describe("Numeric forum ID from moodle_list_forums."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(30)
          .optional()
          .describe("Maximum number of discussions to return. Defaults to 10."),
        includeReplies: z
          .boolean()
          .optional()
          .describe(
            "If true, fetch full thread posts/replies for each discussion (capped at top 5 discussions)."
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ forumId, limit = 10, includeReplies = false }) => {
      try {
        const res = await client.call<{ discussions?: RawDiscussion[] }>(
          "mod_forum_get_forum_discussions",
          {
            forumid: forumId,
            page: 0,
            perpage: limit,
          }
        );

        const discussions = res.discussions || [];
        const repliesMap = new Map<number, Array<{ author?: string; created: string | null; subject?: string; message: string }>>();

        if (includeReplies) {
          await Promise.all(
            discussions.slice(0, 5).map(async (d) => {
              const discId = d.discussion || d.id;
              try {
                const postRes = await client.call<{ posts?: RawPost[] }>(
                  "mod_forum_get_discussion_posts",
                  { discussionid: discId }
                );
                repliesMap.set(
                  discId,
                  (postRes.posts || []).map((p) => ({
                    author: p.author?.fullname,
                    created: formatUnixTime(p.timecreated),
                    subject: p.subject,
                    message: htmlToReadableText(p.message),
                  }))
                );
              } catch {
                // Skip replies on error; initial message is still present
              }
            })
          );
        }

        return jsonToolResult({
          forumId,
          count: discussions.length,
          discussions: discussions.map((d) => {
            const discId = d.discussion || d.id;
            return {
              discussionId: discId,
              subject: d.subject || d.name,
              author: d.userfullname,
              pinned: Boolean(d.pinned),
              created: formatUnixTime(d.created),
              modified: formatUnixTime(d.timemodified),
              replyCount: d.numreplies ?? 0,
              message: htmlToReadableText(d.message),
              ...(repliesMap.has(discId)
                ? { posts: repliesMap.get(discId) }
                : {}),
            };
          }),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );
}
