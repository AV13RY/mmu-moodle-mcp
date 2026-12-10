import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MoodleClient } from "../moodle/client.js";
import { formatUnixTime, htmlToReadableText } from "../moodle/parsers.js";
import {
  READ_ONLY_ANNOTATIONS,
  errorToolResult,
  jsonToolResult,
} from "./helpers.js";

interface RawCourse {
  id: number;
  shortname?: string;
  fullname?: string;
  displayname?: string;
  idnumber?: string;
  summary?: string;
  startdate?: number;
  enddate?: number;
  progress?: number | null;
  completed?: boolean;
  isfavourite?: boolean;
  hidden?: boolean;
  viewurl?: string;
}

interface RawModuleContent {
  type?: string;
  filename?: string;
  filepath?: string;
  filesize?: number;
  fileurl?: string;
  timemodified?: number;
  mimetype?: string;
}

interface RawModule {
  id: number;
  instance?: number;
  name: string;
  modname: string;
  modplural?: string;
  url?: string;
  description?: string;
  visible?: number;
  uservisible?: boolean;
  contents?: RawModuleContent[];
  dates?: Array<{ label: string; timestamp: number }>;
}

interface RawSection {
  id: number;
  name: string;
  section: number;
  summary?: string;
  visible?: number;
  uservisible?: boolean;
  modules?: RawModule[];
}

interface RawPage {
  id: number;
  coursemodule: number;
  course: number;
  name: string;
  intro?: string;
  content?: string;
  timemodified?: number;
}

export function registerCourseTools(server: McpServer, client: MoodleClient): void {
  server.registerTool(
    "moodle_whoami",
    {
      title: "Moodle Account Info",
      description:
        "Verify authentication with MMU Moodle (moodle.mmu.ac.uk) and return the logged-in student's profile and user ID.",
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        const info = await client.getSiteInfo();
        return jsonToolResult({
          sitename: info.sitename,
          siteurl: info.siteurl,
          userid: info.userid,
          username: info.username,
          fullname: info.fullname,
          release: info.release,
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_list_courses",
    {
      title: "List Moodle Courses",
      description:
        "List the student's enrolled university units/courses on MMU Moodle. Filter by timeline classification (all, inprogress, past, future, favourites) or search by keyword.",
      inputSchema: {
        classification: z
          .enum(["all", "inprogress", "past", "future", "favourites"])
          .optional()
          .describe(
            'Timeline filter. Defaults to "all". Use "inprogress" for current semester units.'
          ),
        search: z
          .string()
          .optional()
          .describe("Optional case-insensitive substring filter on course name/code."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ classification = "all", search }) => {
      try {
        let courses: RawCourse[] = [];
        try {
          const res = await client.call<{ courses?: RawCourse[] }>(
            "core_course_get_enrolled_courses_by_timeline_classification",
            {
              classification,
              limit: 0,
              offset: 0,
              sort: "fullname",
            }
          );
          courses = res.courses || [];
        } catch {
          // Fallback to core_enrol_get_users_courses if timeline function is restricted
          const info = await client.getSiteInfo();
          courses = await client.call<RawCourse[]>(
            "core_enrol_get_users_courses",
            { userid: info.userid }
          );
        }

        const q = search?.trim().toLowerCase();
        const filtered = q
          ? courses.filter((c) => {
              const hay = `${c.fullname || ""} ${c.shortname || ""} ${c.idnumber || ""}`.toLowerCase();
              return hay.includes(q);
            })
          : courses;

        return jsonToolResult({
          count: filtered.length,
          courses: filtered.map((c) => ({
            id: c.id,
            shortname: c.shortname,
            fullname: c.fullname || c.displayname,
            idnumber: c.idnumber || undefined,
            startdate: formatUnixTime(c.startdate),
            enddate: formatUnixTime(c.enddate),
            progress: c.progress ?? null,
            isfavourite: c.isfavourite ?? false,
            url: c.viewurl || `${client.getSiteUrl()}/course/view.php?id=${c.id}`,
          })),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_get_course_contents",
    {
      title: "Get Moodle Course Contents",
      description:
        "Retrieve sections, lecture materials, downloadable files (PDFs, slides, briefs), assignments, Turnitin/quiz activities, pages, and links inside a specific Moodle course.",
      inputSchema: {
        courseId: z
          .number()
          .int()
          .positive()
          .describe("Numeric Moodle course ID from moodle_list_courses."),
        sectionNumber: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Optional section index (0 = top/general section) to narrow output."),
        moduleType: z
          .string()
          .optional()
          .describe(
            'Optional module type filter, e.g. "assign", "resource", "folder", "page", "forum", "quiz", "url", "turnitintooltwo".'
          ),
        search: z
          .string()
          .optional()
          .describe("Optional case-insensitive keyword filter across module and file names."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ courseId, sectionNumber, moduleType, search }) => {
      try {
        const sections = await client.call<RawSection[]>(
          "core_course_get_contents",
          { courseid: courseId }
        );

        const q = search?.trim().toLowerCase();
        const typeFilter = moduleType?.trim().toLowerCase();

        const formattedSections = sections
          .filter((sec) =>
            sectionNumber === undefined ? true : sec.section === sectionNumber
          )
          .map((sec) => {
            const modules = (sec.modules || [])
              .filter((mod) => {
                if (typeFilter && mod.modname.toLowerCase() !== typeFilter) {
                  return false;
                }
                if (q) {
                  const fileNames = (mod.contents || [])
                    .map((f) => f.filename || "")
                    .join(" ");
                  const hay = `${mod.name} ${mod.description || ""} ${fileNames}`.toLowerCase();
                  return hay.includes(q);
                }
                return true;
              })
              .map((mod) => ({
                cmid: mod.id,
                instance: mod.instance,
                name: mod.name,
                type: mod.modname,
                url: mod.url,
                description: htmlToReadableText(mod.description) || undefined,
                dates: mod.dates?.map((d) => ({
                  label: d.label,
                  time: formatUnixTime(d.timestamp),
                })),
                files: (mod.contents || [])
                  .filter((c) => c.type === "file" && c.fileurl)
                  .map((f) => ({
                    filename: f.filename,
                    filesize: f.filesize,
                    mimetype: f.mimetype,
                    timemodified: formatUnixTime(f.timemodified),
                    fileurl: f.fileurl,
                  })),
              }));

            return {
              sectionNumber: sec.section,
              name: sec.name,
              summary: htmlToReadableText(sec.summary) || undefined,
              modules,
            };
          })
          .filter((sec) =>
            q || typeFilter ? sec.modules.length > 0 : true
          );

        return jsonToolResult({
          courseId,
          sectionCount: formattedSections.length,
          sections: formattedSections,
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_get_page_content",
    {
      title: "Get Moodle Page Content",
      description:
        "Fetch the readable text content of Moodle Page resources in a course (optionally filtered to a specific page or course module ID).",
      inputSchema: {
        courseId: z
          .number()
          .int()
          .positive()
          .describe("Numeric Moodle course ID."),
        cmid: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional course module ID (cmid) from moodle_get_course_contents."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ courseId, cmid }) => {
      try {
        const res = await client.call<{ pages?: RawPage[] }>(
          "mod_page_get_pages_by_courses",
          { courseids: [courseId] }
        );
        const pages = (res.pages || []).filter((p) =>
          cmid === undefined ? true : p.coursemodule === cmid
        );

        return jsonToolResult({
          courseId,
          count: pages.length,
          pages: pages.map((p) => ({
            id: p.id,
            cmid: p.coursemodule,
            name: p.name,
            intro: htmlToReadableText(p.intro) || undefined,
            content: htmlToReadableText(p.content),
            timemodified: formatUnixTime(p.timemodified),
          })),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );
}
