import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MoodleClient } from "../moodle/client.js";
import { formatUnixTime, htmlToReadableText } from "../moodle/parsers.js";
import {
  READ_ONLY_ANNOTATIONS,
  errorToolResult,
  jsonToolResult,
} from "./helpers.js";

interface RawCalendarEvent {
  id: number;
  name: string;
  description?: string;
  modulename?: string;
  instance?: number;
  eventtype?: string;
  timestart?: number;
  timesort?: number;
  overdue?: boolean;
  url?: string;
  course?: {
    id: number;
    fullname?: string;
    shortname?: string;
  };
  action?: {
    name?: string;
    url?: string;
    actionable?: boolean;
  };
}

interface RawAttachment {
  filename?: string;
  filesize?: number;
  fileurl?: string;
  mimetype?: string;
}

interface RawAssignment {
  id: number;
  cmid: number;
  course: number;
  name: string;
  intro?: string;
  duedate?: number;
  allowsubmissionsfromdate?: number;
  cutoffdate?: number;
  grade?: number;
  introattachments?: RawAttachment[];
}

interface RawAssignmentCourse {
  id: number;
  fullname?: string;
  shortname?: string;
  assignments?: RawAssignment[];
}

interface RawSubmissionStatus {
  lastattempt?: {
    submission?: {
      status?: string;
      timemodified?: number;
    };
    gradingstatus?: string;
    locked?: boolean;
    cansubmit?: boolean;
  };
  feedback?: {
    gradefordisplay?: string;
    gradeddate?: number;
    plugins?: Array<{
      name?: string;
      editorfields?: Array<{ text?: string }>;
    }>;
  };
}

interface RawGradeItem {
  id: number;
  itemname?: string | null;
  itemtype?: string;
  itemmodule?: string | null;
  graderaw?: number | null;
  gradeformatted?: string;
  grademin?: number;
  grademax?: number;
  percentageformatted?: string;
  feedback?: string;
  weightformatted?: string;
}

export function registerAssignmentTools(
  server: McpServer,
  client: MoodleClient
): void {
  server.registerTool(
    "moodle_get_upcoming_deadlines",
    {
      title: "Get Upcoming Moodle Deadlines",
      description:
        "Retrieve upcoming coursework deadlines and calendar action events across all enrolled MMU Moodle courses.",
      inputSchema: {
        daysAhead: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe("How many days ahead to look. Defaults to 30."),
        includeOverdueDays: z
          .number()
          .int()
          .min(0)
          .max(90)
          .optional()
          .describe(
            "How many days back to include for recently due/overdue items. Defaults to 7."
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum number of events to return (1-50). Defaults to 25."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ daysAhead = 30, includeOverdueDays = 7, limit = 25 }) => {
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const fromSec = nowSec - includeOverdueDays * 86_400;
        const toSec = nowSec + daysAhead * 86_400;

        const res = await client.call<{ events?: RawCalendarEvent[] }>(
          "core_calendar_get_action_events_by_timesort",
          {
            timesortfrom: fromSec,
            timesortto: toSec,
            limitnum: limit,
          }
        );

        const events = res.events || [];
        return jsonToolResult({
          window: {
            from: formatUnixTime(fromSec),
            to: formatUnixTime(toSec),
          },
          count: events.length,
          deadlines: events.map((ev) => ({
            id: ev.id,
            name: ev.name,
            courseId: ev.course?.id,
            courseName: ev.course?.fullname || ev.course?.shortname,
            moduleType: ev.modulename,
            instanceId: ev.instance,
            dueAt: formatUnixTime(ev.timesort || ev.timestart),
            overdue: Boolean(ev.overdue),
            description: htmlToReadableText(ev.description) || undefined,
            url: ev.action?.url || ev.url,
          })),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_list_assignments",
    {
      title: "List Moodle Assignments",
      description:
        "List Moodle assignments with due dates, assignment briefs/descriptions, attached brief files, and optional submission/grading status. Note: if a unit uses Turnitin instead of standard Moodle Assignments, also check moodle_get_course_contents.",
      inputSchema: {
        courseIds: z
          .array(z.number().int().positive())
          .optional()
          .describe(
            "Optional list of course IDs. If omitted, fetches assignments across all enrolled courses."
          ),
        onlyUpcoming: z
          .boolean()
          .optional()
          .describe("If true, only include assignments whose due date is in the future."),
        includeSubmissionStatus: z
          .boolean()
          .optional()
          .describe(
            "If true, also query your submission & grading status for each assignment (capped at 15 assignments)."
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({
      courseIds,
      onlyUpcoming = false,
      includeSubmissionStatus = false,
    }) => {
      try {
        const params: Record<string, unknown> = {};
        if (courseIds && courseIds.length > 0) {
          params.courseids = courseIds;
        }

        const res = await client.call<{ courses?: RawAssignmentCourse[] }>(
          "mod_assign_get_assignments",
          params
        );

        const nowSec = Math.floor(Date.now() / 1000);
        const flat: Array<{
          courseId: number;
          courseName?: string;
          assignment: RawAssignment;
        }> = [];

        for (const course of res.courses || []) {
          for (const a of course.assignments || []) {
            if (onlyUpcoming && (!a.duedate || a.duedate < nowSec)) {
              continue;
            }
            flat.push({
              courseId: course.id,
              courseName: course.fullname || course.shortname,
              assignment: a,
            });
          }
        }

        // Sort soonest due first, undated last
        flat.sort((x, y) => {
          const dx = x.assignment.duedate || Number.MAX_SAFE_INTEGER;
          const dy = y.assignment.duedate || Number.MAX_SAFE_INTEGER;
          return dx - dy;
        });

        const statusMap = new Map<number, unknown>();
        if (includeSubmissionStatus) {
          const toCheck = flat.slice(0, 15);
          await Promise.all(
            toCheck.map(async ({ assignment }) => {
              try {
                const st = await client.call<RawSubmissionStatus>(
                  "mod_assign_get_submission_status",
                  { assignid: assignment.id }
                );
                const feedbackComments = (st.feedback?.plugins || [])
                  .flatMap((p) => p.editorfields || [])
                  .map((f) => htmlToReadableText(f.text))
                  .filter(Boolean)
                  .join("\n\n");

                statusMap.set(assignment.id, {
                  submissionStatus: st.lastattempt?.submission?.status || "unknown",
                  lastModified: formatUnixTime(
                    st.lastattempt?.submission?.timemodified
                  ),
                  gradingStatus: st.lastattempt?.gradingstatus || "unknown",
                  grade: st.feedback?.gradefordisplay
                    ? htmlToReadableText(st.feedback.gradefordisplay)
                    : undefined,
                  gradedAt: formatUnixTime(st.feedback?.gradeddate),
                  feedback: feedbackComments || undefined,
                });
              } catch {
                statusMap.set(assignment.id, {
                  error: "Could not fetch submission status",
                });
              }
            })
          );
        }

        return jsonToolResult({
          count: flat.length,
          assignments: flat.map(({ courseId, courseName, assignment }) => ({
            id: assignment.id,
            cmid: assignment.cmid,
            courseId,
            courseName,
            name: assignment.name,
            dueDate: formatUnixTime(assignment.duedate),
            openDate: formatUnixTime(assignment.allowsubmissionsfromdate),
            cutoffDate: formatUnixTime(assignment.cutoffdate),
            maxGrade: assignment.grade,
            description: htmlToReadableText(assignment.intro) || undefined,
            attachments: (assignment.introattachments || []).map((att) => ({
              filename: att.filename,
              filesize: att.filesize,
              mimetype: att.mimetype,
              fileurl: att.fileurl,
            })),
            url: `${client.getSiteUrl()}/mod/assign/view.php?id=${assignment.cmid}`,
            ...(statusMap.has(assignment.id)
              ? { status: statusMap.get(assignment.id) }
              : {}),
          })),
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );

  server.registerTool(
    "moodle_get_grades",
    {
      title: "Get Moodle Course Grades",
      description:
        "Retrieve the student's grades, percentages, weights, and tutor feedback for a specific Moodle course.",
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
        const info = await client.getSiteInfo();
        const res = await client.call<{
          usergrades?: Array<{
            courseid: number;
            userfullname?: string;
            gradeitems?: RawGradeItem[];
          }>;
        }>("gradereport_user_get_grade_items", {
          courseid: courseId,
          userid: info.userid,
        });

        const userGrade = res.usergrades?.[0];
        const items = (userGrade?.gradeitems || []).map((item) => ({
          id: item.id,
          name: item.itemname || (item.itemtype === "course" ? "Course Total" : item.itemtype),
          type: item.itemtype,
          module: item.itemmodule || undefined,
          grade: item.gradeformatted ? htmlToReadableText(item.gradeformatted) : null,
          raw: item.graderaw ?? null,
          range:
            item.grademin !== undefined && item.grademax !== undefined
              ? `${item.grademin}-${item.grademax}`
              : undefined,
          percentage: item.percentageformatted
            ? htmlToReadableText(item.percentageformatted)
            : undefined,
          weight: item.weightformatted
            ? htmlToReadableText(item.weightformatted)
            : undefined,
          feedback: htmlToReadableText(item.feedback) || undefined,
        }));

        return jsonToolResult({
          courseId,
          count: items.length,
          gradeItems: items,
        });
      } catch (err) {
        return errorToolResult(err);
      }
    }
  );
}
