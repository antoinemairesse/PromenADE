import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentPrompt: vi.fn(),
  agentCreate: vi.fn(),
  pickAgent: vi.fn(),
  notify: vi.fn(),
  pick: vi.fn(),
  choose: vi.fn(),
  openTask: vi.fn(),
  ensureIdeMcp: vi.fn(),
}));
vi.mock("@/features/ade-agent/ideMcp", () => ({ ensureIdeMcp: mocks.ensureIdeMcp }));
vi.mock("@/workbench/notificationStore", () => ({ notify: mocks.notify }));
vi.mock("@/workbench/inputDialogs", () => ({ pickItems: mocks.pick, chooseItem: mocks.choose }));
vi.mock("@/features/agents/commitMessage", () => ({ pickAgent: mocks.pickAgent }));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return {
    ...real,
    commands: { ...real.commands, agentPrompt: mocks.agentPrompt, agentCreate: mocks.agentCreate },
  };
});

import type { AgentProvider, AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { useJobs } from "@/features/ade-agent/session";
import { chooseReviewLanguage, reviewPrompt, reviewWithAi, setReviewLanguage, useReviewLanguage } from "./aiReview";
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
  mocks.ensureIdeMcp.mockResolvedValue(true);
});
afterEach(() => {
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map() });
  useJobs.setState({ jobs: {} });
  useAgents.setState({ providers: [] });
  setReviewLanguage("English");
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
    for (const tool of ["show_review_plan", "annotate_code_batch", "clear_annotations"])
      expect(prompt).toContain(`\`${tool}\``);
    expect(prompt).toContain("Do not change any file.");
    expect(prompt).toContain("in English.");
    expect(reviewPrompt("main", [file("a.ts")], "French")).toContain(
      "Write the summaries, the notes and your answer in French.",
    );
  });

  it("leaves the files not to review out of the diff it asks the agent to read", () => {
    const prompt = reviewPrompt("origin/main", [file("a.ts")], "English", { count: 3, patterns: ["yarn.lock"] });
    expect(prompt).toContain("3 other changed files are not to review");
    expect(prompt).toContain(
      "`git diff $(git merge-base HEAD origin/main) -- . ':(exclude,glob)**/yarn.lock' ':(exclude,glob)**/yarn.lock/**'`",
    );
    expect(reviewPrompt("origin/main", [file("a.ts")])).toContain("`git diff $(git merge-base HEAD origin/main)` and");
  });

  it("is written in the language the user chose, English by default", async () => {
    expect(useReviewLanguage.getState().language).toBe("English");
    mocks.choose.mockResolvedValue("French");
    expect(Object.keys(await import("./aiReview").then((m) => m.REVIEW_LANGUAGES))).toContain("French");
    await chooseReviewLanguage();
    expect(useReviewLanguage.getState().language).toBe("French");
    expect(localStorage.getItem("promenade.review.language")).toBe("French");
  });
});

describe("reviewWithAi", () => {
  it("asks the session working on the changed files, without leaving the editor", async () => {
    useAgents.setState({
      tasks: new Map([
        ["other", task("other", "/elsewhere", 9)],
        ["mine", task("mine", "/repo", 1)],
      ]),
    });
    expect(await reviewWithAi()).toBe(true);
    expect(mocks.pick).not.toHaveBeenCalled();
    // The IDE's MCP server is offered first, so the review can show up in the IDE.
    expect(mocks.ensureIdeMcp).toHaveBeenCalled();
    expect(mocks.agentPrompt).toHaveBeenCalledWith(
      "mine",
      expect.objectContaining({ text: expect.stringContaining("- src/a.ts\n- src/b.ts [new, not committed]") }),
      false,
    );
    expect(mocks.openTask).not.toHaveBeenCalled();
    expect(useJobs.getState().jobs.review).toEqual(expect.objectContaining({ task: "mine" }));
  });

  it("lets the user pick a session when none works on the files", async () => {
    useAgents.setState({ tasks: new Map([["other", task("other", "/elsewhere")]]) });
    setReviewLanguage("French");
    mocks.pick.mockResolvedValue(["other"]);
    expect(await reviewWithAi()).toBe(true);
    expect(mocks.agentPrompt.mock.calls[0]![0]).toBe("other");
    expect(mocks.agentPrompt.mock.calls[0]![1].text).toContain("in French.");

    mocks.pick.mockResolvedValue(null);
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.agentPrompt).toHaveBeenCalledTimes(1);
  });

  it("starts a session when none is open", async () => {
    mocks.pickAgent.mockReturnValue({ provider: "claude", config: [{ id: "mode", value: "default" }] });
    mocks.agentCreate.mockResolvedValue({ status: "ok", data: task("new", "/repo") });
    useAgents.setState({
      providers: [
        {
          id: "claude",
          config: [{ id: "mode", category: "mode", values: [{ value: "default" }, { value: "auto" }] }],
        },
      ] as unknown as AgentProvider[],
    });
    expect(await reviewWithAi()).toBe(true);
    // A review only reads: its session runs in auto mode.
    expect(mocks.agentCreate.mock.calls[0]![0].config).toEqual([{ id: "mode", value: "auto" }]);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(mocks.agentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.objectContaining({ text: expect.stringContaining("show_review_plan") }),
      }),
    );
    expect(useJobs.getState().jobs.review?.task).toBe("new");
  });

  it("says so when no agent can start, and does nothing without changes", async () => {
    mocks.pickAgent.mockReturnValue(null);
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ title: "No coding agent available" }));
    useReview.setState({ files: [] });
    expect(await reviewWithAi()).toBe(false);
    expect(mocks.agentPrompt).not.toHaveBeenCalled();
  });
});
