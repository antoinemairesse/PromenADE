import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mergeBase: vi.fn(),
  diff: vi.fn(),
  status: vi.fn(),
  fileAt: vi.fn(),
}));
const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });
const err = (message: string) => Promise.resolve({ status: "error" as const, error: { kind: "notFound", message } });

vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return {
    ...real,
    commands: {
      ...real.commands,
      vcsMergeBase: mocks.mergeBase,
      vcsDiffWithWorktree: mocks.diff,
      vcsStatus: mocks.status,
      vcsFileAt: mocks.fileAt,
    },
  };
});

import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { baseText, loadReview, resetReview, reviewFileAt, setTarget, startReview, useReview } from "./store";
import { targetChoices } from "./target";

beforeEach(() => {
  localStorage.clear();
  resetReview();
  useProject.setState({
    project: { root: "/repo", name: "repo", isGit: true, trusted: true } as unknown as ProjectInfo,
  });
  mocks.mergeBase.mockImplementation((_repo: unknown, _a: string, b: string) =>
    b === "origin/main" ? ok("base1") : err(`unknown ${b}`),
  );
  mocks.diff.mockImplementation(() => ok([{ path: "src/a.ts", kind: "modified", oldPath: null }]));
  mocks.status.mockImplementation(() =>
    ok([{ path: "/repo/src/new.ts", relPath: "src/new.ts", staged: null, unstaged: "untracked", renamedFrom: null }]),
  );
  mocks.fileAt.mockImplementation(() => ok("base text\n"));
});

afterEach(() => {
  vi.clearAllMocks();
  useProject.setState({ project: null });
});

describe("review store", () => {
  it("compares with the merge base of HEAD and the first target branch that exists", async () => {
    await startReview();
    const s = useReview.getState();
    expect(s).toMatchObject({ active: true, status: "ready", target: "origin/main", base: "base1" });
    expect(mocks.diff).toHaveBeenCalledWith(null, "base1");
    expect(s.files.map((f) => `${f.rel}:${f.kind}`)).toEqual(["src/a.ts:modified", "src/new.ts:untracked"]);
  });

  it("uses the target branch chosen for the project, and remembers it", async () => {
    mocks.mergeBase.mockImplementation(() => ok("base2"));
    await setTarget("origin/release");
    expect(mocks.mergeBase).toHaveBeenCalledWith(null, "HEAD", "origin/release");
    expect(useReview.getState()).toMatchObject({ target: "origin/release", base: "base2" });

    resetReview();
    await loadReview();
    expect(useReview.getState().target).toBe("origin/release");
  });

  it("reports when no target branch exists", async () => {
    mocks.mergeBase.mockImplementation(() => err("none"));
    await startReview();
    expect(useReview.getState()).toMatchObject({ status: "error", error: "noTarget", files: [] });
  });

  it("finds a file of the running review only", async () => {
    await loadReview();
    expect(reviewFileAt("/repo/src/a.ts")).toBeNull();
    await startReview();
    expect(reviewFileAt("\\repo\\src\\a.ts" as string)?.rel).toBe("src/a.ts");
    expect(reviewFileAt("/repo/src/other.ts")).toBeNull();
  });

  it("reads a file's text at the base once, and none for new files", async () => {
    await startReview();
    const [modified, untracked] = useReview.getState().files;
    expect(await baseText(modified!)).toBe("base text\n");
    expect(await baseText(modified!)).toBe("base text\n");
    expect(mocks.fileAt).toHaveBeenCalledTimes(1);
    expect(mocks.fileAt).toHaveBeenCalledWith("/repo/src/a.ts", "base1");
    expect(await baseText(untracked!)).toBe("");
  });
});

describe("targetChoices", () => {
  it("offers remote branches first, without the current branch or HEAD aliases", () => {
    expect(
      targetChoices([
        { name: "feature", remote: false, current: true },
        { name: "main", remote: false, current: false },
        { name: "origin/main", remote: true, current: false },
        { name: "origin/HEAD", remote: true, current: false },
        { name: "origin/develop", remote: true, current: false },
      ]),
    ).toEqual(["origin/develop", "origin/main", "main"]);
  });
});
