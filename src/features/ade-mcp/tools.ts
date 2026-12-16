/**
 * What PromenADE's MCP tools do in the window (crates/ide-host/src/mcp/promenade.rs declares
 * them): each takes the agent's arguments, paths already resolved to absolute ones, shows its
 * result and returns the text the agent reads back.
 */
import { addAnnotation, annotationsOf, clearAnnotations } from "@/features/ade-review/annotations";
import { describeBlocks, unexplained } from "@/features/ade-review/blocks";
import { openMergeRequestPage } from "@/features/ade-review/mergeRequest";
import { samePath } from "@/features/ade-review/model";
import { RISKS, addPlanPoint, setPlan, type PlanFile, type PlanPoint } from "@/features/ade-review/plan";
import { REVIEW_TOOL_WINDOW } from "@/features/ade-review";
import { currentLineStats } from "@/features/ade-review/stats";
import { startReview, useReview } from "@/features/ade-review/store";
import { toolWindowService } from "@/workbench/contributions";
import { asArgs, int, list, oneOf, optInt, optStr, str, type Args } from "./args";
import { TASK_STATUSES, describeTasks, showTasks, updateTask, useTaskList } from "./tasks";

export const TASKS_TOOL_WINDOW = "promenade.tasks";

/** Shows a tool window without taking the focus from what the user is doing. */
const reveal = (id: string) => toolWindowService().show(id, false);

const optList = (args: Args, name: string) => {
  const value = args[name];
  return value === undefined || value === null || (Array.isArray(value) && !value.length) ? [] : list(args, name);
};

function points(args: Args, name: string): PlanPoint[] {
  return optList(args, name).map((raw, i) => {
    const p = asArgs(raw);
    try {
      return { text: str(p, "text"), path: optStr(p, "filePath"), line: optInt(p, "line") };
    } catch (e) {
      throw new Error(`${name}[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
}

/** The review's path relative to its root, as the agent names files. */
const relOf = (path: string) => useReview.getState().files.find((f) => samePath(f.path, path))?.rel ?? path;

/** The blocks of changes still unexplained, by file (absolute path), in the review's files. */
async function blocksLeft(): Promise<Array<[string, string]>> {
  const stats = await currentLineStats();
  const notes = (path: string) => annotationsOf(path);
  return Object.entries(stats)
    .map(([path, s]) => [path, describeBlocks(unexplained(s.blocks, notes(path)))] as [string, string])
    .filter(([, left]) => left !== "");
}

async function showReviewPlan(args: Args): Promise<string> {
  const files: PlanFile[] = list(args, "files").map((raw, i) => {
    const entry = asArgs(raw);
    try {
      return {
        path: str(entry, "path"),
        risk: oneOf(entry, "risk", RISKS),
        summary: str(entry, "summary"),
        focus: optStr(entry, "focus"),
        test: entry.test === true,
      };
    } catch (e) {
      throw new Error(`files[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
  setPlan({
    summary: optStr(args, "summary"),
    overview: optStr(args, "overview"),
    risks: points(args, "risks"),
    questions: points(args, "questions"),
    files,
  });
  reveal(REVIEW_TOOL_WINDOW);
  if (!useReview.getState().active) await startReview();
  void openMergeRequestPage(false);
  const counts = RISKS.map((r) => [r, files.filter((f) => f.risk === r).length] as const).filter(([, n]) => n);
  const left = await blocksLeft();
  return [
    `Review plan shown on the merge request page and in the Review window: ${counts.map(([r, n]) => `${n} ${r}`).join(", ")}.`,
    left.length
      ? `Now explain every block of changes, without exception, with annotate_code_batch: the notes of one or several files per call (up to ${MAX_BATCH_NOTES}), not one call per block:\n${left
          .map(([path, blocks]) => `- ${relOf(path)}: lines ${blocks}`)
          .join("\n")}`
      : "Every block of changes is already explained.",
  ].join("\n");
}

/**
 * Files listed after each note: the agent annotates block by block, so in a review of hundreds
 * of files listing them all would repeat the whole review in every answer (the plan lists them
 * once).
 */
const OTHERS_SHOWN = 10;

function othersLeft(files: ReadonlyArray<[string, string]>): string {
  const shown = files.slice(0, OTHERS_SHOWN).map(([p, b]) => `${relOf(p)} (lines ${b})`);
  const more = files.length - shown.length;
  return more ? `${shown.join("; ")}; and ${more} more file${more === 1 ? "" : "s"}` : shown.join("; ");
}

async function annotateCode(args: Args): Promise<string> {
  const path = str(args, "filePath");
  const line = int(args, "line");
  const endLine = optInt(args, "endLine") ?? line;
  if (endLine < line) throw new Error("`endLine` must not be before `line`");
  const text = str(args, "text");
  // Risks and questions belong on the merge request page, not between the lines of code.
  const kind = oneOf(args, "kind", ["note", "risk", "question"] as const, "note");
  if (kind !== "note") {
    addPlanPoint(kind, { text, path, line });
    return `The ${kind} is shown on the merge request page (not in the code).`;
  }
  const note = addAnnotation({ path, line, endLine, text, kind: "note" });
  // Once over every file: an agent annotates block by block, in reviews of hundreds of files.
  const all = await blocksLeft();
  const left = all.filter(([p]) => samePath(p, path));
  const here = left.length
    ? `Still unexplained in this file: lines ${left[0]![1]}.`
    : "Every block of this file is explained.";
  const elsewhere = all.filter(([p]) => !samePath(p, path));
  return [
    `Note ${note.id} added on line ${line}, folded in the gutter until the reviewer opens it.`,
    here,
    elsewhere.length ? `Other files left: ${othersLeft(elsewhere)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Notes past this in one call are refused: the agent sends the rest in another call. */
export const MAX_BATCH_NOTES = 200;

/** `annotate_code` for many blocks: every note checked first, so a bad one adds none. */
async function annotateCodeBatch(args: Args): Promise<string> {
  const raw = list(args, "notes");
  if (!raw.length) throw new Error("`notes` is empty");
  if (raw.length > MAX_BATCH_NOTES)
    throw new Error(`At most ${MAX_BATCH_NOTES} notes per call: send the others in another call`);
  const notes = raw.map((entry, i) => {
    const n = asArgs(entry);
    try {
      const line = int(n, "line");
      const endLine = optInt(n, "endLine") ?? line;
      if (endLine < line) throw new Error("`endLine` must not be before `line`");
      return { path: str(n, "filePath"), line, endLine, text: str(n, "text") };
    } catch (e) {
      throw new Error(`notes[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
  for (const note of notes) addAnnotation({ ...note, kind: "note" });
  const files = new Set(notes.map((n) => relOf(n.path)));
  const left = await blocksLeft();
  const here = left.filter(([p]) => notes.some((n) => samePath(n.path, p)));
  const elsewhere = left.filter(([p]) => !notes.some((n) => samePath(n.path, p)));
  return [
    `${notes.length} note${notes.length === 1 ? "" : "s"} added in ${files.size} file${files.size === 1 ? "" : "s"}, folded in the gutter until the reviewer opens them.`,
    here.length
      ? `Still unexplained in these files: ${here.map(([p, b]) => `${relOf(p)} (lines ${b})`).join("; ")}.`
      : "Every block of these files is explained.",
    elsewhere.length ? `Other files left: ${othersLeft(elsewhere)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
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
  annotate_code_batch: annotateCodeBatch,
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
