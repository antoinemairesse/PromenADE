import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ agentPrompt: vi.fn(), notify: vi.fn(), pick: vi.fn(), openTask: vi.fn() }));
vi.mock("@/workbench/notificationStore", () => ({ notify: mocks.notify }));
vi.mock("@/workbench/inputDialogs", () => ({ pickItems: mocks.pick }));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, agentPrompt: mocks.agentPrompt } };
});

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { reviewPrompt, reviewWithAi } from "./aiReview";
import type { ReviewFile } from "./model";
import { resetReview, useReview } from "./store";

const file = (rel: string, kind: ReviewFile["kind"] = "modified", oldRel: string | null = null): ReviewFile => ({
  path: `/repo/${rel}`,
  rel,
  kind,
  oldRel,
});
const task = (id: string, cwd: string, updatedMs = 1) =>
  ({ id, title: id, status: "ready", cwd, updatedMs }) as AgentTask;

beforeEach(() => {
  resetReview();
  useReview.setState({
    active: true,
    status: "ready",
    root: "/repo",
    target: "origin/main",
    base: "b",
    files: [file("src/a.ts"), file("src/b.ts", "untracked")],
  });
  mocks.agentPrompt.mockResolvedValue({ status: "ok", data: null });
});
afterEach(() => {
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map() });
});

describe("reviewPrompt", () => {
  it("lists the files and asks for the plan and the notes with the IDE's tools", () => {
    const prompt = reviewPrompt("origin/main", [
      file("a.ts"),
      file("new.ts", "renamed", "old.ts"),
      file("x.ts", "untracked"),
    ]);
    expect(prompt).toContain("against `origin/main`");
    expect(prompt).toContain("- a.ts\n- new.ts (from old.ts) [renamed]\n- x.ts [new, not committed]");
    for (const tool of ["show_review_plan", "annotate_code", "clear_annotations"])
      expect(prompt).toContain(`\`${tool}\``);
    expect(prompt).toContain("Do not change any file.");
  });
});

describe("reviewWithAi", () => {
  it("asks the session working on the changed files, and shows it", async () => {
    useAgents.setState({
      tasks: new Map([
        ["other", task("other", "/elsewhere", 9)],
        ["mine", task("mine", "/repo", 1)],
      ]),
    });
    expect(await reviewWithAi()).toBe(true);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(mocks.agentPrompt).toHaveBeenCalledWith(
      "mine",
      expect.objectContaining({ text: expect.stringContaining("- src/a.ts\n- src/b.ts [new, not committed]") }),
      false,
    );
    expect(mocks.openTask).toHaveBeenCalledWith("mine", { focus: false });
  });

  it("lets the user pick a session when none works on the files", async () => {
    useAgents.setState({ tasks: new Map([["other", task("other", "/elsewhere")]]) });
    mocks.pick.mockResolvedValue(["other"]);
    expect(await reviewWithAi()).toBe(true);
    expect(mocks.agentPrompt.mock.calls[0]![0]).toBe("other");

    mocks.pick.mockResolvedValue(null);
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.agentPrompt).toHaveBeenCalledTimes(1);
  });

  it("says so when no session is open, or there is nothing to review", async () => {
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: "No agent session to review the changes" }),
    );
    useReview.setState({ files: [] });
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.agentPrompt).not.toHaveBeenCalled();
  });
});
