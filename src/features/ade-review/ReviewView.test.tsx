import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ openFile: vi.fn(), settingsSet: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, settingsSet: mocks.settingsSet } };
});
vi.mock("@/workbench/contributions", async (original) => {
  const real = await original<typeof import("@/workbench/contributions")>();
  return { ...real, editorService: () => ({ openFile: mocks.openFile }) };
});

import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { ReviewView } from "./ReviewView";
import { resetReview, useReview } from "./store";
import { resetViewed, useViewed } from "./viewed";
import { useLineStats } from "./stats";
import { useReviewLanguage } from "./aiReview";
import { addDraft, resetDrafts, useDrafts } from "@/features/ade-comment/drafts";

const project = (isGit: boolean) =>
  useProject.setState({ project: { root: "/repo", name: "repo", isGit, trusted: true } as unknown as ProjectInfo });

beforeEach(() => {
  resetReview();
  resetViewed();
  project(true);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useProject.setState({ project: null });
  useLineStats.setState({ base: null, stats: {} });
  resetDrafts();
});

describe("ReviewView", () => {
  it("says when the project has no Git repository", () => {
    project(false);
    render(<ReviewView />);
    expect(screen.getByText("No Git repository in this project")).toBeInTheDocument();
  });

  it("starts the review as soon as the window is shown", async () => {
    const store = await import("./store");
    const start = vi.spyOn(store, "startReview").mockResolvedValue();
    render(<ReviewView />);
    expect(start).toHaveBeenCalledTimes(1);
    start.mockRestore();
  });

  it("says when the IDE's MCP server is off, and turns it on", () => {
    useReview.setState({
      active: true,
      status: "ready",
      root: "/repo",
      target: "main",
      base: "b",
      files: [{ path: "/repo/a.ts", rel: "a.ts", kind: "modified", oldRel: null }],
    });
    render(<ReviewView />);
    expect(screen.getByRole("note")).toHaveTextContent("The IDE's MCP server is off");
    fireEvent.click(screen.getByRole("button", { name: "Turn On" }));
    expect(mocks.settingsSet).toHaveBeenCalledWith("global", "mcpServer.enabled", "true");
  });

  it("lists the changed files and opens one in the editor", () => {
    useReview.setState({
      active: true,
      status: "ready",
      root: "/repo",
      target: "origin/main",
      base: "b",
      files: [
        { path: "/repo/src/a.ts", rel: "src/a.ts", kind: "modified", oldRel: null },
        { path: "/repo/gone.ts", rel: "gone.ts", kind: "deleted", oldRel: null },
      ],
    });
    render(<ReviewView />);
    expect(screen.getByText("2 files changed against origin/main")).toBeInTheDocument();
    fireEvent.click(screen.getByText("a.ts"));
    expect(mocks.openFile).toHaveBeenCalledWith("/repo/src/a.ts");
    expect(screen.getByText("gone.ts").closest("button")).toBeDisabled();
  });

  it("asks for a target branch when none is found", () => {
    useReview.setState({ active: true, status: "error", error: "noTarget" });
    render(<ReviewView />);
    expect(screen.getAllByText("No target branch found").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Choose Target Branch…" })).toBeInTheDocument();
  });

  it("shows which files are viewed and how many", () => {
    useReview.setState({
      active: true,
      status: "ready",
      root: "/repo",
      target: "origin/main",
      base: "b",
      files: [
        { path: "/repo/a.ts", rel: "a.ts", kind: "modified", oldRel: null },
        { path: "/repo/b.ts", rel: "b.ts", kind: "modified", oldRel: null },
      ],
    });
    useViewed.setState({ root: "/repo", marks: { "a.ts": "h" } });
    render(<ReviewView />);
    expect(screen.getByText("1/2 viewed")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Viewed: a.ts" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Viewed: b.ts" })).not.toBeChecked();
  });

  it("shows each file's changed lines and unsent comments, and sends the comments from here", () => {
    useReview.setState({
      active: true,
      status: "ready",
      root: "/repo",
      target: "origin/main",
      base: "b",
      files: [{ path: "/repo/src/a.ts", rel: "src/a.ts", kind: "modified", oldRel: null }],
    });
    useLineStats.setState({ base: "b", stats: { "/repo/src/a.ts": { added: 12, removed: 3, blocks: [] } } });
    addDraft({ path: "/repo/src/a.ts", from: 1, to: 1, code: "x", text: "why?" });
    addDraft({ path: "/repo/src/a.ts", from: 2, to: 2, code: "y", text: "rename" });
    useReviewLanguage.setState({ language: "French" });
    render(<ReviewView />);
    expect(screen.getByText("+12")).toBeInTheDocument();
    expect(screen.getByText("−3")).toBeInTheDocument();
    expect(screen.getByLabelText("2 comments")).toHaveTextContent("2");
    expect(screen.getByText("Review in French")).toBeInTheDocument();
    expect(screen.getByText("2 comments not sent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to Agent" })).toBeEnabled();
    useDrafts.setState({ sending: true });
  });
});
