/**
 * What PromenADE's MCP tools do in the window (crates/ide-host/src/mcp/promenade.rs declares
 * them): each takes the agent's arguments, paths already resolved to absolute ones, shows its
 * result and returns the text the agent reads back.
 */
import { BLOCK_LEVELS, addAnnotation, annotationsOf, clearAnnotations } from "@/features/ade-review/annotations";
import { describeBlocks, unexplained } from "@/features/ade-review/blocks";
import { openMergeRequestPage } from "@/features/ade-review/mergeRequest";
import { pathKey, samePath } from "@/features/ade-review/model";
import {
  RISKS,
  addPlanRisk,
  groupFiles,
  markReviewed,
  mergePlan,
  setPlan,
  usePlan,
  type PlanFile,
  type PlanPoint,
} from "@/features/ade-review/plan";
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

/** The review's files, in the plan's order (code, trivial changes, tests), by path key. */
function reviewOrder(): Map<string, number> {
  const groups = groupFiles(useReview.getState().files, usePlan.getState().plan);
  const order = new Map<string, number>();
  [...groups.code, ...groups.trivial, ...groups.tests].forEach((p, i) => order.set(pathKey(p.file.path), i));
  return order;
}

/**
 * The files the reviewer has still to go through, by absolute path, in the review's order, each
 * with its blocks of changes that have no note yet. A file is done once the reviewer sent its
 * notes or listed it in `done` (it needs no note), or when every block of it has a note.
 */
async function filesLeft(): Promise<Array<[string, string]>> {
  const stats = await currentLineStats();
  const order = reviewOrder();
  const done = new Set(
    (usePlan.getState().plan?.files ?? []).filter((f) => f.reviewed !== undefined).map((f) => pathKey(f.path)),
  );
  const at = (path: string) => order.get(pathKey(path)) ?? Number.MAX_SAFE_INTEGER;
  return Object.entries(stats)
    .filter(([path]) => !done.has(pathKey(path)))
    .map(([path, s]) => [path, describeBlocks(unexplained(s.blocks, annotationsOf(path)))] as [string, string])
    .filter(([, left]) => left !== "")
    .sort((a, b) => at(a[0]) - at(b[0]));
}

/** Marks `paths` as done by the reviewer, with their text now, to tell later when they change. */
async function finish(paths: readonly string[]): Promise<void> {
  const stats = await currentLineStats();
  const hashes = new Map(Object.entries(stats).map(([path, s]) => [pathKey(path), s.hash ?? ""]));
  markReviewed(new Map(paths.map((p) => [p, hashes.get(pathKey(p)) ?? ""])));
}

/** What a reviewer is told about which blocks deserve a note, in the answers of the tools. */
const WHAT_TO_NOTE =
  "Explain only the blocks worth explaining: skip imports, docstrings and comments, formatting, renames and other changes with nothing to say; split a large new block (a new function, class or file) into several notes, one per part that does one thing.";

/** A mark out of 10, when given. */
function optScore(entry: Args): number | undefined {
  if (entry.score == null) return undefined;
  const score = int(entry, "score");
  if (score > 10) throw new Error("`score` must be an integer from 1 to 10");
  return score;
}

/** A plan entry: on an update, a file already in the plan may give only what changes. */
function planFile(entry: Args, update: boolean): Partial<PlanFile> & { path: string } {
  const path = str(entry, "path");
  const known = update && usePlan.getState().plan?.files.some((f) => samePath(f.path, path));
  const optional = <T>(name: string, read: () => T): T | undefined =>
    known && entry[name] == null ? undefined : read();
  return {
    path,
    risk: optional("risk", () => oneOf(entry, "risk", RISKS)),
    summary: optional("summary", () => str(entry, "summary")),
    focus: optional("focus", () => optStr(entry, "focus")),
    test: optional("test", () => entry.test === true),
    score: optScore(entry),
  };
}

async function showReviewPlan(args: Args): Promise<string> {
  const update = args.update === true && usePlan.getState().plan !== null;
  const raw = update ? optList(args, "files") : list(args, "files");
  const files = raw.map((r, i) => {
    try {
      return planFile(asArgs(r), update);
    } catch (e) {
      throw new Error(`files[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
  const given = (name: string) => args[name] !== undefined;
  // A new plan replaces the previous one; an update changes only what it gives.
  const plan = mergePlan(update ? usePlan.getState().plan : null, {
    summary: !update || given("summary") ? optStr(args, "summary") : undefined,
    overview: !update || given("overview") ? optStr(args, "overview") : undefined,
    risks: !update || given("risks") ? points(args, "risks") : undefined,
    files,
  });
  setPlan(plan);
  reveal(REVIEW_TOOL_WINDOW);
  if (!useReview.getState().active) await startReview();
  void openMergeRequestPage(false);
  const counts = RISKS.map((r) => [r, plan.files.filter((f) => f.risk === r).length] as const).filter(([, n]) => n);
  const left = await filesLeft();
  return [
    `Review plan ${update ? "updated" : "shown"} on the merge request page and in the Review window: ${counts.map(([r, n]) => `${n} ${r}`).join(", ")}.`,
    left.length
      ? `Now go file by file in this order: read the file's changes, then send its notes with annotate_code_batch before moving on to the next file (small files may share a call, up to ${MAX_BATCH_NOTES} notes). ${WHAT_TO_NOTE} List the files you finish without any note in \`done\`. Changed lines of each file:\n${left
          .map(([path, blocks]) => `- ${relOf(path)}: lines ${blocks}`)
          .join("\n")}`
      : "Every file is already reviewed.",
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
  const level = optLevel(args);
  // A risk belongs on the merge request page, not between the lines of code. Questions are gone
  // from the review: an older agent's question is a note like the others.
  const kind = oneOf(args, "kind", ["note", "risk", "question"] as const, "note");
  if (kind === "risk") {
    addPlanRisk({ text, path, line });
    return "The risk is shown on the merge request page (not in the code).";
  }
  const note = addAnnotation({ path, line, endLine, text, kind: "note", ...(level ? { level } : {}) });
  // Once over every file: an agent annotates block by block, in reviews of hundreds of files.
  const elsewhere = (await filesLeft()).filter(([p]) => !samePath(p, path));
  return [
    `Note ${note.id} added on line ${line}, folded in the gutter until the reviewer opens it.`,
    "Prefer annotate_code_batch with the file's other notes; list a file you finish in its `done`.",
    elsewhere.length ? `Other files left: ${othersLeft(elsewhere)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A block's risk, when given. */
const optLevel = (args: Args) => (args.level == null ? null : oneOf(args, "level", BLOCK_LEVELS));

/** Notes past this in one call are refused: the agent sends the rest in another call. */
export const MAX_BATCH_NOTES = 200;

/**
 * `annotate_code` for many blocks: every note checked first, so a bad one adds none. The files of
 * its notes, and those of `done` (nothing in them is worth a note), are done.
 */
async function annotateCodeBatch(args: Args): Promise<string> {
  const raw = optList(args, "notes");
  const done = optList(args, "done").map((p, i) => {
    if (typeof p !== "string" || !p) throw new Error(`done[${i}] must be a file path`);
    return p;
  });
  if (!raw.length && !done.length) throw new Error("Give `notes`, or the files `done` without notes");
  if (raw.length > MAX_BATCH_NOTES)
    throw new Error(`At most ${MAX_BATCH_NOTES} notes per call: send the others in another call`);
  const notes = raw.map((entry, i) => {
    const n = asArgs(entry);
    try {
      const line = int(n, "line");
      const endLine = optInt(n, "endLine") ?? line;
      if (endLine < line) throw new Error("`endLine` must not be before `line`");
      const level = optLevel(n);
      return { path: str(n, "filePath"), line, endLine, text: str(n, "text"), ...(level ? { level } : {}) };
    } catch (e) {
      throw new Error(`notes[${i}]: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
  for (const note of notes) addAnnotation({ ...note, kind: "note" });
  await finish([...notes.map((n) => n.path), ...done]);
  const files = new Set(notes.map((n) => relOf(n.path)));
  const left = await filesLeft();
  const [next, ...others] = left;
  return [
    notes.length
      ? `${notes.length} note${notes.length === 1 ? "" : "s"} added in ${files.size} file${files.size === 1 ? "" : "s"}, folded in the gutter until the reviewer opens them.`
      : "",
    done.length ? `Done without notes: ${done.map(relOf).join(", ")}.` : "",
    next
      ? `Next file: ${relOf(next[0])} (changed lines ${next[1]}).${others.length ? ` Then: ${othersLeft(others)}.` : ""}`
      : "Every file of the review is reviewed: call show_review_plan with `update: true` to finish.",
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
