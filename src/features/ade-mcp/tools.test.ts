import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ show: vi.fn(), startReview: vi.fn() }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  toolWindowService: () => ({ show: mocks.show }),
}));
vi.mock("@/features/ade-review/store", async (original) => ({
  ...(await original<typeof import("@/features/ade-review/store")>()),
  startReview: mocks.startReview,
}));

import { resetAnnotations, useAnnotations } from "@/features/ade-review/annotations";
import { changedSinceReview, clearPlan, usePlan } from "@/features/ade-review/plan";
import { useLineStats } from "@/features/ade-review/stats";
import { useReview } from "@/features/ade-review/store";
import { handleMcpRequest } from "@/features/mcp/requests";
import { commands } from "@/platform/ipc";
import { activate } from "./index";
import { clearTasks, useTaskList } from "./tasks";
import { runTool } from "./tools";

beforeEach(() => {
  resetAnnotations();
  clearPlan();
  clearTasks();
});
afterEach(() => vi.clearAllMocks());

describe("show_review_plan", () => {
  it("shows the plan in the Review window, starting the review", async () => {
    const result = await runTool("show_review_plan", {
      summary: "Adds login",
      files: [
        { path: "/r/a.ts", risk: "high", summary: "auth", focus: "token expiry" },
        { path: "/r/b.ts", risk: "trivial", summary: "rename" },
        { path: "/r/c.ts", risk: "high", summary: "session" },
      ],
    });
    expect(result.split("\n")[0]).toBe(
      "Review plan shown on the merge request page and in the Review window: 2 high, 1 trivial.",
    );
    expect(usePlan.getState().plan).toEqual({
      summary: "Adds login",
      overview: null,
      risks: [],
      files: [
        { path: "/r/a.ts", risk: "high", summary: "auth", focus: "token expiry", test: false },
        { path: "/r/b.ts", risk: "trivial", summary: "rename", focus: null, test: false },
        { path: "/r/c.ts", risk: "high", summary: "session", focus: null, test: false },
      ],
    });
    expect(mocks.show).toHaveBeenCalledWith("review", false);
    expect(mocks.startReview).toHaveBeenCalled();
  });

  it("keeps the overview, the risks with their places, and the tests", async () => {
    await runTool("show_review_plan", {
      overview: "## How\n```mermaid\ngraph LR; a-->b\n```",
      risks: [{ text: "Shared state", filePath: "/r/a.ts", line: 4 }, { text: "Slow" }],
      files: [
        { path: "/r/a.ts", risk: "high", summary: "auth" },
        { path: "/r/a.test.ts", risk: "low", summary: "tests", test: true },
      ],
    });
    const plan = usePlan.getState().plan!;
    expect(plan.overview).toContain("mermaid");
    expect(plan.risks).toEqual([
      { text: "Shared state", path: "/r/a.ts", line: 4 },
      { text: "Slow", path: null, line: null },
    ]);
    expect(plan.files[1]!.test).toBe(true);
    await expect(
      runTool("show_review_plan", { risks: [{}], files: [{ path: "/r/a.ts", risk: "low", summary: "x" }] }),
    ).rejects.toThrow("risks[0]: `text`");
  });

  it("completes the plan on an update, the files merged by path, and takes a mark out of 10", async () => {
    await runTool("show_review_plan", {
      summary: "First take",
      files: [
        { path: "/r/a.ts", risk: "high", summary: "auth" },
        { path: "/r/b.ts", risk: "low", summary: "ui" },
      ],
    });
    const answer = await runTool("show_review_plan", {
      update: true,
      overview: "## How",
      risks: [{ text: "Token reuse", filePath: "/r/a.ts", line: 9 }],
      files: [
        { path: "/r/a.ts", score: 4 },
        { path: "/r/b.ts", score: 9, risk: "trivial" },
      ],
    });
    expect(answer.split("\n")[0]).toBe(
      "Review plan updated on the merge request page and in the Review window: 1 high, 1 trivial.",
    );
    const plan = usePlan.getState().plan!;
    expect(plan.summary).toBe("First take");
    expect(plan.overview).toBe("## How");
    expect(plan.risks).toEqual([{ text: "Token reuse", path: "/r/a.ts", line: 9 }]);
    expect(plan.files.map((f) => [f.path, f.risk, f.summary, f.score])).toEqual([
      ["/r/a.ts", "high", "auth", 4],
      ["/r/b.ts", "trivial", "ui", 9],
    ]);
    // Without a plan to update, an update is a new plan: its files are needed.
    clearPlan();
    await expect(runTool("show_review_plan", { update: true, summary: "x" })).rejects.toThrow("`files`");
    await expect(
      runTool("show_review_plan", { files: [{ path: "/r/a.ts", risk: "low", summary: "x", score: 11 }] }),
    ).rejects.toThrow("files[0]: `score` must be an integer from 1 to 10");
  });

  it("says which entry is wrong", async () => {
    await expect(
      runTool("show_review_plan", { files: [{ path: "/r/a.ts", risk: "huge", summary: "x" }] }),
    ).rejects.toThrow("files[0]: `risk` must be one of high, medium, low, trivial");
    await expect(runTool("show_review_plan", { files: [] })).rejects.toThrow("`files` must be a non-empty array");
  });
});

describe("annotations", () => {
  it("adds notes and clears them by file or all", async () => {
    expect(await runTool("annotate_code", { filePath: "/r/a.ts", line: 3, text: "why" })).toMatch(
      /^Note n\d+ added on line 3,/,
    );
    await runTool("annotate_code", { filePath: "/r/a.ts", line: 5, endLine: 7, text: "how" });
    await runTool("annotate_code", { filePath: "/r/b.ts", line: 1, text: "what" });
    expect(useAnnotations.getState().items.map((a) => [a.path, a.line, a.endLine, a.kind])).toEqual([
      ["/r/a.ts", 3, 3, "note"],
      ["/r/a.ts", 5, 7, "note"],
      ["/r/b.ts", 1, 1, "note"],
    ]);
    expect(await runTool("clear_annotations", { filePath: "/r/a.ts" })).toBe("Removed 2 notes.");
    expect(await runTool("clear_annotations", {})).toBe("Removed 1 note.");
  });

  it("moves risks to the merge request page, and makes an older agent's question a note", async () => {
    expect(await runTool("annotate_code", { filePath: "/r/a.ts", line: 5, text: "may break", kind: "risk" })).toBe(
      "The risk is shown on the merge request page (not in the code).",
    );
    await runTool("annotate_code", { filePath: "/r/b.ts", line: 1, text: "sure?", kind: "question" });
    expect(useAnnotations.getState().items.map((a) => [a.path, a.kind, a.text])).toEqual([
      ["/r/b.ts", "note", "sure?"],
    ]);
    expect(usePlan.getState().plan?.risks).toEqual([{ text: "may break", path: "/r/a.ts", line: 5 }]);
  });

  it("keeps each block's risk level, and refuses an unknown one", async () => {
    await runTool("annotate_code", { filePath: "/r/a.ts", line: 2, text: "why", level: "high" });
    await runTool("annotate_code_batch", {
      notes: [
        { filePath: "/r/a.ts", line: 5, text: "how", level: "low" },
        { filePath: "/r/b.ts", line: 1, text: "what" },
      ],
    });
    expect(useAnnotations.getState().items.map((a) => a.level)).toEqual(["high", "low", undefined]);
    await expect(
      runTool("annotate_code_batch", { notes: [{ filePath: "/r/a.ts", line: 1, text: "x", level: "huge" }] }),
    ).rejects.toThrow("notes[0]: `level` must be one of low, medium, high");
  });

  it("goes file by file: notes or `done` finish a file, and a file changed since shows", async () => {
    useReview.setState({
      status: "ready",
      base: "b1",
      root: "/r",
      files: [
        { path: "/r/a.ts", rel: "a.ts", kind: "modified", oldRel: null },
        { path: "/r/b.ts", rel: "b.ts", kind: "modified", oldRel: null },
      ],
    });
    useLineStats.setState({
      base: "b1",
      stats: {
        "/r/a.ts": {
          added: 5,
          removed: 0,
          blocks: [
            { start: 3, end: 4 },
            { start: 10, end: 12 },
          ],
          hash: "a1",
        },
        "/r/b.ts": { added: 1, removed: 0, blocks: [{ start: 1, end: 1 }], hash: "b1" },
      },
    });
    const plan = await runTool("show_review_plan", {
      files: [
        { path: "/r/a.ts", risk: "high", summary: "x" },
        { path: "/r/b.ts", risk: "low", summary: "y" },
      ],
    });
    expect(plan).toContain("file by file in this order");
    expect(plan).toContain("skip imports, docstrings and comments");
    expect(plan).toContain("- a.ts: lines 3-4, 10-12\n- b.ts: lines 1");
    const first = await runTool("annotate_code", { filePath: "/r/a.ts", line: 3, endLine: 4, text: "why" });
    expect(first).toContain("Other files left: b.ts (lines 1).");
    // A file's notes finish it, even when some of its blocks have none.
    const batch = await runTool("annotate_code_batch", { notes: [{ filePath: "/r/b.ts", line: 1, text: "what" }] });
    expect(batch).toContain("Next file: a.ts (changed lines 10-12).");
    const done = await runTool("annotate_code_batch", { done: ["/r/a.ts"] });
    expect(done).toContain("Done without notes: a.ts.");
    expect(done).toContain("Every file of the review is reviewed");
    expect(usePlan.getState().plan!.files.map((f) => f.reviewed)).toEqual(["a1", "b1"]);
    await expect(runTool("annotate_code_batch", {})).rejects.toThrow(/`notes`, or the files `done`/);

    // Edited since: its notes may be out of date.
    const hashes: Record<string, string> = { "/r/a.ts": "a2", "/r/b.ts": "b1" };
    expect(changedSinceReview(usePlan.getState().plan, (p) => hashes[p]).map((f) => f.path)).toEqual(["/r/a.ts"]);
    useReview.setState({ status: "idle", base: null, root: null, files: [] });
    useLineStats.setState({ base: null, stats: {} });
  });

  it("lists only the first other files left, in a big review", async () => {
    const rels = Array.from({ length: 13 }, (_, i) => `f${i}.ts`);
    useReview.setState({
      status: "ready",
      base: "b1",
      root: "/r",
      files: rels.map((rel) => ({ path: `/r/${rel}`, rel, kind: "modified", oldRel: null })),
    });
    useLineStats.setState({
      base: "b1",
      stats: Object.fromEntries(
        rels.map((rel) => [`/r/${rel}`, { added: 1, removed: 0, blocks: [{ start: 1, end: 1 }] }]),
      ),
    });
    const answer = await runTool("annotate_code", { filePath: "/r/f0.ts", line: 1, text: "why" });
    expect(answer).toContain("f10.ts (lines 1); and 2 more files.");
    expect(answer).not.toContain("f11.ts");
    useReview.setState({ status: "idle", base: null, root: null, files: [] });
    useLineStats.setState({ base: null, stats: {} });
  });

  it("adds the notes of several files in one call, and none when one is wrong", async () => {
    const answer = await runTool("annotate_code_batch", {
      notes: [
        { filePath: "/r/a.ts", line: 3, text: "why" },
        { filePath: "/r/a.ts", line: 5, endLine: 7, text: "how" },
        { filePath: "/r/b.ts", line: 1, text: "what" },
      ],
    });
    expect(answer).toMatch(/^3 notes added in 2 files,/);
    expect(useAnnotations.getState().items.map((a) => [a.path, a.line, a.endLine])).toEqual([
      ["/r/a.ts", 3, 3],
      ["/r/a.ts", 5, 7],
      ["/r/b.ts", 1, 1],
    ]);
    await runTool("clear_annotations", {});
    await expect(
      runTool("annotate_code_batch", {
        notes: [
          { filePath: "/r/a.ts", line: 3, text: "ok" },
          { filePath: "/r/a.ts", line: 9, endLine: 2, text: "bad" },
        ],
      }),
    ).rejects.toThrow("notes[1]: `endLine` must not be before `line`");
    expect(useAnnotations.getState().items).toEqual([]);
    await expect(runTool("annotate_code_batch", { notes: [] })).rejects.toThrow();
  });

  it("rejects a bad range or kind", async () => {
    await expect(runTool("annotate_code", { filePath: "/r/a.ts", line: 5, endLine: 2, text: "x" })).rejects.toThrow(
      "`endLine` must not be before `line`",
    );
    await expect(runTool("annotate_code", { filePath: "/r/a.ts", line: 0, text: "x" })).rejects.toThrow("`line`");
    await expect(runTool("annotate_code", { filePath: "/r/a.ts", line: 1, text: "x", kind: "bug" })).rejects.toThrow(
      "`kind` must be one of note, risk, question",
    );
  });
});

describe("tasks", () => {
  it("shows a checklist and moves it forward", async () => {
    expect(await runTool("show_tasks", { title: "Login", tasks: ["Read the code", "Change it"] })).toBe(
      "Task list shown:\n[ ] 1. Read the code\n[ ] 2. Change it",
    );
    expect(mocks.show).toHaveBeenCalledWith("promenade.tasks", false);
    expect(await runTool("update_task", { task: 1, status: "done" })).toBe("[x] 1. Read the code\n[ ] 2. Change it");
    expect(await runTool("update_task", { task: 2, status: "blocked", note: "needs a key" })).toBe(
      "[x] 1. Read the code\n[!] 2. Change it (needs a key)",
    );
    expect(useTaskList.getState().list?.title).toBe("Login");
    await expect(runTool("update_task", { task: 3, status: "done" })).rejects.toThrow("No step 3: the list has 2");
  });

  it("needs a list before an update", async () => {
    await expect(runTool("update_task", { task: 1, status: "done" })).rejects.toThrow("call show_tasks first");
  });
});

describe("over MCP", () => {
  it("answers the window's request with the tool's result, or its error", async () => {
    const dispose = activate();
    const respond = vi.spyOn(commands, "mcpRespondWith").mockResolvedValue({ status: "ok", data: null });
    try {
      await handleMcpRequest(7, { type: "promenade", tool: "show_tasks", args: { tasks: ["One"] } });
      expect(respond).toHaveBeenCalledWith(7, true, null, "Task list shown:\n[ ] 1. One");
      await handleMcpRequest(8, { type: "promenade", tool: "update_task", args: { task: 9, status: "done" } });
      expect(respond).toHaveBeenCalledWith(8, false, "No step 9: the list has 1", null);
    } finally {
      respond.mockRestore();
      dispose();
    }
  });
});
