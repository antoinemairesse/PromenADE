/**
 * What PromenADE's MCP tools do in the window (crates/ide-host/src/mcp/promenade.rs declares
 * them): each takes the agent's arguments, paths already resolved to absolute ones, shows its
 * result and returns the text the agent reads back.
 */
import { ANNOTATION_KINDS, addAnnotation, clearAnnotations } from "@/features/ade-review/annotations";
import { RISKS, setPlan, type PlanFile } from "@/features/ade-review/plan";
import { REVIEW_TOOL_WINDOW } from "@/features/ade-review";
import { startReview, useReview } from "@/features/ade-review/store";
import { toolWindowService } from "@/workbench/contributions";
import { asArgs, int, list, oneOf, optInt, optStr, str, type Args } from "./args";
import { TASK_STATUSES, describeTasks, showTasks, updateTask, useTaskList } from "./tasks";

export const TASKS_TOOL_WINDOW = "promenade.tasks";

/** Shows a tool window without taking the focus from what the user is doing. */
const reveal = (id: string) => toolWindowService().show(id, false);

async function showReviewPlan(args: Args): Promise<string> {
  const files: PlanFile[] = list(args, "files").map((raw, i) => {
    const entry = asArgs(raw);
    try {
      return {
        path: str(entry, "path"),
        risk: oneOf(entry, "risk", RISKS),
        summary: str(entry, "summary"),
        focus: optStr(entry, "focus"),
      };
    } catch (e) {
      throw new Error(`files[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
  setPlan({ summary: optStr(args, "summary"), files });
  reveal(REVIEW_TOOL_WINDOW);
  if (!useReview.getState().active) await startReview();
  const counts = RISKS.map((r) => [r, files.filter((f) => f.risk === r).length] as const).filter(([, n]) => n);
  return `Review plan shown in the Review window: ${counts.map(([r, n]) => `${n} ${r}`).join(", ")}.`;
}

function annotateCode(args: Args): string {
  const path = str(args, "filePath");
  const line = int(args, "line");
  const endLine = optInt(args, "endLine") ?? line;
  if (endLine < line) throw new Error("`endLine` must not be before `line`");
  const note = addAnnotation({
    path,
    line,
    endLine,
    text: str(args, "text"),
    kind: oneOf(args, "kind", ANNOTATION_KINDS, "note"),
  });
  return `Note ${note.id} shown above line ${line}.`;
}

function clear(args: Args): string {
  const n = clearAnnotations(optStr(args, "filePath"));
  return `Removed ${n} note${n === 1 ? "" : "s"}.`;
}

function showTaskList(args: Args): string {
  const texts = list(args, "tasks").map((t, i) => {
    if (typeof t !== "string" || !t.trim()) throw new Error(`tasks[${i}] must be a non-empty string`);
    return t.trim();
  });
  const shown = showTasks(optStr(args, "title"), texts);
  reveal(TASKS_TOOL_WINDOW);
  return `Task list shown:\n${describeTasks(shown)}`;
}

function update(args: Args): string {
  updateTask(int(args, "task"), oneOf(args, "status", TASK_STATUSES), optStr(args, "note"));
  return describeTasks(useTaskList.getState().list!);
}

export const TOOLS: Record<string, (args: Args) => string | Promise<string>> = {
  show_review_plan: showReviewPlan,
  annotate_code: annotateCode,
  clear_annotations: clear,
  show_tasks: showTaskList,
  update_task: update,
};

/** Runs tool `name` with the raw arguments the window received. */
export async function runTool(name: string, raw: unknown): Promise<string> {
  const tool = TOOLS[name];
  if (!tool) throw new Error(`Unknown PromenADE tool: ${name}`);
  return tool(asArgs(raw));
}
