import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ agentPrompt: vi.fn(), ensureIdeMcp: vi.fn() }));
vi.mock("@/features/ade-agent/ideMcp", () => ({ ensureIdeMcp: mocks.ensureIdeMcp }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, agentPrompt: mocks.agentPrompt } };
});

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { useJobs } from "@/features/ade-agent/session";
import { openReviewDialog, useReviewDialog } from "./aiReview";
import { ReviewAiDialog } from "./ReviewAiDialog";
import { resetReview, useReview } from "./store";

const task = (id: string, cwd: string) =>
  ({ id, title: `Session ${id}`, status: "ready", cwd, updatedMs: 1 }) as AgentTask;

beforeEach(() => {
  resetReview();
  useReview.setState({
    active: true,
    status: "ready",
    root: "/repo",
    target: "origin/main",
    base: "b",
    files: [{ path: "/repo/a.ts", rel: "a.ts", kind: "modified", oldRel: null }],
  });
  useAgents.setState({ tasks: new Map([["mine", task("mine", "/repo")]]) });
  mocks.agentPrompt.mockResolvedValue({ status: "ok", data: null });
  mocks.ensureIdeMcp.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map() });
  useJobs.setState({ jobs: {} });
  useReviewDialog.setState({ open: false });
});

describe("ReviewAiDialog", () => {
  it("sends the review with the user's context to the session chosen, the working one by default", async () => {
    render(<ReviewAiDialog />);
    expect(screen.queryByRole("dialog")).toBeNull();
    openReviewDialog();
    expect(await screen.findByText("Session mine")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Context for the reviewer"), {
      target: { value: "The retries must not block checkout." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start Review" }));
    await waitFor(() => expect(mocks.agentPrompt).toHaveBeenCalled());
    expect(mocks.agentPrompt.mock.calls[0]![0]).toBe("mine");
    expect(mocks.agentPrompt.mock.calls[0]![1].text).toContain("> The retries must not block checkout.");
    expect(useReviewDialog.getState().open).toBe(false);
  });
});
