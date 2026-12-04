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
import { clearPlan, usePlan } from "@/features/ade-review/plan";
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
    expect(result).toBe("Review plan shown in the Review window: 2 high, 1 trivial.");
    expect(usePlan.getState().plan).toEqual({
      summary: "Adds login",
      files: [
        { path: "/r/a.ts", risk: "high", summary: "auth", focus: "token expiry" },
        { path: "/r/b.ts", risk: "trivial", summary: "rename", focus: null },
        { path: "/r/c.ts", risk: "high", summary: "session", focus: null },
      ],
    });
    expect(mocks.show).toHaveBeenCalledWith("review", false);
    expect(mocks.startReview).toHaveBeenCalled();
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
    expect(await runTool("annotate_code", { filePath: "/r/a.ts", line: 3, text: "why" })).toBe(
      "Note n1 shown above line 3.".replace("n1", useAnnotations.getState().items[0]!.id),
    );
    await runTool("annotate_code", { filePath: "/r/a.ts", line: 5, endLine: 7, text: "risky", kind: "risk" });
    await runTool("annotate_code", { filePath: "/r/b.ts", line: 1, text: "?", kind: "question" });
    expect(useAnnotations.getState().items.map((a) => [a.path, a.line, a.endLine, a.kind])).toEqual([
      ["/r/a.ts", 3, 3, "note"],
      ["/r/a.ts", 5, 7, "risk"],
      ["/r/b.ts", 1, 1, "question"],
    ]);
    expect(await runTool("clear_annotations", { filePath: "/r/a.ts" })).toBe("Removed 2 notes.");
    expect(await runTool("clear_annotations", {})).toBe("Removed 1 note.");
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
