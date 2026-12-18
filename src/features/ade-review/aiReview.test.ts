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
import {
  NOTE_STYLE_INFO,
  chooseNoteStyle,
  chooseReviewLanguage,
  reviewPrompt,
  reviewWithAi,
  setNoteStyle,
  setReviewLanguage,
  useNoteStyle,
  useReviewLanguage,
  updatePrompt,
} from "./aiReview";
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
  setNoteStyle("structured");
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
    expect(reviewPrompt("main", [file("a.ts")], { language: "French" })).toContain(
      "Write the summaries, the notes and your answer in French.",
    );
  });

  it("asks for the plan first, then the notes file by file, then the plan completed", () => {
    const prompt = reviewPrompt("origin/main", [file("a.ts")]);
    const at = (text: string) => {
      const i = prompt.indexOf(text);
      expect(i, text).toBeGreaterThan(-1);
      return i;
    };
    expect(at("`git diff --stat $(git merge-base HEAD origin/main)`")).toBeLessThan(
      at("`show_review_plan` right away"),
    );
    expect(at("`show_review_plan` right away")).toBeLessThan(at("Then go file by file"));
    expect(at("before moving on to the next file")).toBeLessThan(at("`update: true`"));
    expect(prompt).toContain("`score`, an integer from 1 to 10");
    expect(prompt).toContain("Give each note its `level`");
    // Trivial changes get no note, large blocks several, and only real risks are reported.
    expect(prompt).toContain("Leave out imports, docstrings and comments");
    expect(prompt).toContain("gets several notes");
    expect(prompt).toContain("no far-fetched scenarios");
    expect(prompt).toContain("`done`");
    expect(prompt).not.toMatch(/question/i);
  });

  it("writes the notes in the style chosen, and passes the user's context on", () => {
    expect(reviewPrompt("main", [file("a.ts")])).toContain(NOTE_STYLE_INFO.structured.prompt);
    const prompt = reviewPrompt("main", [file("a.ts")], {
      style: "reviewer",
      context: "Ticket ACME-42.\nFocus on the retries.",
    });
    expect(prompt).toContain(NOTE_STYLE_INFO.reviewer.prompt);
    expect(prompt).not.toContain(NOTE_STYLE_INFO.structured.prompt);
    expect(prompt).toContain("> Ticket ACME-42.\n> Focus on the retries.");
    expect(reviewPrompt("main", [file("a.ts")], { context: "  " })).not.toContain("What I want you to know");
  });

  it("leaves the files not to review out of the diff it asks the agent to read", () => {
    const prompt = reviewPrompt("origin/main", [file("a.ts")], { skipped: { count: 3, patterns: ["yarn.lock"] } });
    expect(prompt).toContain("3 other changed files are not to review");
    expect(prompt).toContain(
      "`git diff --stat $(git merge-base HEAD origin/main) -- . ':(exclude,glob)**/yarn.lock' ':(exclude,glob)**/yarn.lock/**'`",
    );
    expect(reviewPrompt("origin/main", [file("a.ts")])).toContain(
      "`git diff --stat $(git merge-base HEAD origin/main)`,",
    );
  });

  it("is written in the language the user chose, English by default", async () => {
    expect(useReviewLanguage.getState().language).toBe("English");
    mocks.choose.mockResolvedValue("French");
    expect(Object.keys(await import("./aiReview").then((m) => m.REVIEW_LANGUAGES))).toContain("French");
    await chooseReviewLanguage();
    expect(useReviewLanguage.getState().language).toBe("French");
    expect(localStorage.getItem("promenade.review.language")).toBe("French");
  });

  it("keeps the note style the user chose, What / Why / Watch by default", async () => {
    expect(useNoteStyle.getState().style).toBe("structured");
    mocks.choose.mockResolvedValue("Reviewer comment");
    await chooseNoteStyle();
    expect(useNoteStyle.getState().style).toBe("reviewer");
    expect(localStorage.getItem("promenade.review.noteStyle")).toBe("reviewer");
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

  it("asks the session the user chose, with the context the user gave", async () => {
    useAgents.setState({
      tasks: new Map([
        ["mine", task("mine", "/repo", 1)],
        ["other", task("other", "/elsewhere", 9)],
      ]),
    });
    const other = useAgents.getState().tasks.get("other")!;
    expect(await reviewWithAi({ session: other, context: "Focus on the auth" })).toBe(true);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(mocks.agentPrompt.mock.calls[0]![0]).toBe("other");
    expect(mocks.agentPrompt.mock.calls[0]![1].text).toContain("> Focus on the auth");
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

describe("updatePrompt", () => {
  it("asks to review again only the files changed, with the same rules for the notes", () => {
    const prompt = updatePrompt("origin/main", [file("a.ts"), file("b.ts")], { style: "headline", language: "French" });
    expect(prompt).toContain("- a.ts\n- b.ts");
    expect(prompt).toContain("call `clear_annotations` with its `filePath`");
    expect(prompt).toContain("`git diff $(git merge-base HEAD origin/main) -- <file>`");
    expect(prompt).toContain(NOTE_STYLE_INFO.headline.prompt);
    expect(prompt).toContain("Leave out imports, docstrings and comments");
    expect(prompt).toContain("`update: true`");
    expect(prompt).toContain("in French");
    expect(prompt).not.toMatch(/question/i);
  });
});
