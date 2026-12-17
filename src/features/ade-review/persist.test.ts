import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  branch: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return {
    ...real,
    commands: {
      ...real.commands,
      vcsBranchInfo: mocks.branch,
      fsReadTexts: mocks.read,
      vcsWritePatch: mocks.write,
    },
  };
});

import { addAnnotation, resetAnnotations, useAnnotations } from "./annotations";
import { clearPlan, setPlan, usePlan, type ReviewPlan } from "./plan";
import { WRITE_DELAY_MS, followReviewPersistence, fromSaved, reviewFile, toSaved, type SavedReview } from "./persist";
import { resetReview, useReview } from "./store";

const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });
const file = (rel: string) => ({ path: `/repo/${rel}`, rel, kind: "modified" as const, oldRel: null });
const plan: ReviewPlan = {
  summary: "Retries webhooks",
  overview: null,
  risks: [{ text: "Blocks", path: "/repo/a.py", line: 3 }],
  files: [{ path: "/repo/a.py", risk: "high", summary: "retries", focus: null, test: false, score: 6 }],
};

/** Settles the promises the persistence waits on. */
const settle = () => vi.advanceTimersByTimeAsync(0);

const ready = (target = "origin/main", loads = 1) =>
  useReview.setState({
    active: true,
    status: "ready",
    root: "/repo",
    target,
    base: "b",
    loads,
    files: [file("a.py"), file("b.py")],
  });

let stop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  resetReview();
  resetAnnotations();
  clearPlan();
  mocks.branch.mockImplementation(() => ok({ head: "feature/retries" }));
  mocks.read.mockImplementation(() => ok([null]));
  mocks.write.mockImplementation(() => ok(null));
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("saved reviews", () => {
  it("keep paths relative to the repository, and come back without the files left out", () => {
    addAnnotation({ path: "/repo/a.py", line: 3, endLine: 5, text: "why", kind: "note", level: "high" });
    addAnnotation({ path: "/repo/gone.py", line: 1, endLine: 1, text: "old", kind: "note" });
    const saved = toSaved("/repo", "feature/retries", "origin/main", plan, useAnnotations.getState().items);
    expect(saved.plan!.files[0]!.path).toBe("a.py");
    expect(saved.plan!.risks[0]!.path).toBe("a.py");
    expect(saved.notes.map((n) => n.path)).toEqual(["a.py", "gone.py"]);
    const back = fromSaved("/repo", JSON.parse(JSON.stringify(saved)) as SavedReview, ["/repo/a.py"]);
    expect(back.plan).toEqual(plan);
    expect(back.notes).toEqual([
      expect.objectContaining({ path: "/repo/a.py", line: 3, endLine: 5, text: "why", level: "high" }),
    ]);
    // New ids: they must not meet those of notes added later.
    expect(back.notes[0]!.id).toMatch(/^s\d+-0$/);
  });

  it("are one file per branch and target, in the project's own folder", () => {
    const one = reviewFile("/repo", "feature/retries", "origin/main");
    expect(one).toMatch(/^\/repo\/\.openidea\/promenade\/reviews\/feature_retries__origin_main-\w+\.json$/);
    expect(reviewFile("/repo", "feature/retries", "origin/develop")).not.toBe(one);
  });
});

describe("followReviewPersistence", () => {
  it("saves the AI review once the agent pauses, out of Git", async () => {
    stop = followReviewPersistence();
    ready();
    await settle();
    setPlan(plan);
    addAnnotation({ path: "/repo/a.py", line: 3, endLine: 3, text: "why", kind: "note" });
    expect(mocks.write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
    await settle();
    const target = reviewFile("/repo", "feature/retries", "origin/main");
    expect(mocks.write).toHaveBeenCalledWith("/repo/.openidea/promenade/.gitignore", "*\n", null);
    const [, text] = mocks.write.mock.calls.find(([path]) => path === target)!;
    const saved = JSON.parse(text as string) as SavedReview;
    expect(saved.plan?.summary).toBe("Retries webhooks");
    expect(saved.notes).toEqual([expect.objectContaining({ path: "a.py", text: "why" })]);
  });

  it("shows the saved review again when the review loads after a restart", async () => {
    const saved = toSaved("/repo", "feature/retries", "origin/main", plan, [
      { id: "n1", path: "/repo/a.py", line: 3, endLine: 4, text: "why", kind: "note" },
      { id: "n2", path: "/repo/gone.py", line: 1, endLine: 1, text: "old", kind: "note" },
    ]);
    mocks.read.mockImplementation(() => ok([JSON.stringify(saved)]));
    stop = followReviewPersistence();
    ready();
    await settle();
    expect(mocks.read).toHaveBeenCalledWith([reviewFile("/repo", "feature/retries", "origin/main")]);
    expect(usePlan.getState().plan?.summary).toBe("Retries webhooks");
    expect(useAnnotations.getState().items.map((a) => [a.path, a.line])).toEqual([["/repo/a.py", 3]]);
    // Restoring is not a change to save.
    await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("puts another branch's review away when the review moves to that branch", async () => {
    stop = followReviewPersistence();
    ready();
    await settle();
    setPlan(plan);
    mocks.branch.mockImplementation(() => ok({ head: "feature/other" }));
    ready("origin/main", 2);
    await settle();
    // Saved for its branch before going away.
    expect(mocks.write).toHaveBeenCalledWith(
      reviewFile("/repo", "feature/retries", "origin/main"),
      expect.stringContaining("Retries webhooks"),
      null,
    );
    expect(usePlan.getState().plan).toBeNull();
    expect(mocks.read).toHaveBeenLastCalledWith([reviewFile("/repo", "feature/other", "origin/main")]);
  });
});
