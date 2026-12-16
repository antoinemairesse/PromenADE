import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mergeBase: vi.fn(),
  diff: vi.fn(),
  status: vi.fn(),
  fileAt: vi.fn(),
  branchInfo: vi.fn(),
  mergeRequestOfBranch: vi.fn(),
}));
vi.mock("@/features/ade-gitlab/store", () => ({ mergeRequestOfBranch: mocks.mergeRequestOfBranch }));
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
      vcsBranchInfo: mocks.branchInfo,
    },
  };
});

import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { baseText, loadReview, resetReview, reviewFileAt, setTarget, startReview, useReview } from "./store";
import { targetChoices } from "./target";
import { excludePathspecs, isSkipped, setSkippedPatterns, skippedPatterns, DEFAULT_SKIPPED } from "./skipped";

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
  mocks.branchInfo.mockImplementation(() => ok({ head: "feature/x", upstream: "origin/feature/x" }));
  mocks.mergeRequestOfBranch.mockResolvedValue(null);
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

  it("keeps lockfiles and generated code apart, and follows the project's own patterns", async () => {
    mocks.diff.mockImplementation(() =>
      ok([
        { path: "src/a.ts", kind: "modified", oldPath: null },
        { path: "pnpm-lock.yaml", kind: "modified", oldPath: null },
        { path: "web/dist/app.js", kind: "added", oldPath: null },
        { path: "src/api/generated/client.ts", kind: "modified", oldPath: null },
      ]),
    );
    await startReview();
    const rels = (list: readonly { rel: string }[]) => list.map((f) => f.rel);
    expect(rels(useReview.getState().files)).toEqual(["src/a.ts", "src/new.ts"]);
    expect(rels(useReview.getState().skipped)).toEqual([
      "pnpm-lock.yaml",
      "src/api/generated/client.ts",
      "web/dist/app.js",
    ]);
    setSkippedPatterns("/repo", ["src/api/**"]);
    await loadReview();
    expect(rels(useReview.getState().skipped)).toEqual(["src/api/generated/client.ts"]);
    expect(useReview.getState().files).toHaveLength(4);
  });

  it("tries the candidate branches one after the other, stopping at the first that exists", async () => {
    await startReview();
    expect(mocks.mergeBase.mock.calls.map((c) => c[2])).toEqual(["origin/HEAD", "origin/main"]);
  });

  it("compares with the target branch of the current branch's GitLab merge request", async () => {
    mocks.mergeRequestOfBranch.mockResolvedValue({ iid: 7, targetBranch: "develop", webUrl: "" });
    mocks.mergeBase.mockImplementation((_repo: unknown, _a: string, b: string) =>
      b === "origin/develop" ? ok("baseDev") : ok("other"),
    );
    await startReview();
    expect(mocks.mergeRequestOfBranch).toHaveBeenCalledWith("feature/x");
    expect(useReview.getState()).toMatchObject({ status: "ready", target: "origin/develop", base: "baseDev" });
    // Asked once per branch, not at each reload.
    await loadReview();
    expect(mocks.mergeRequestOfBranch).toHaveBeenCalledTimes(1);
  });

  it("keeps the loaded review shown while it reloads", async () => {
    await startReview();
    const files = useReview.getState().files;
    let during: string | null = null;
    mocks.diff.mockImplementation(() => {
      during = useReview.getState().status;
      return ok([{ path: "src/a.ts", kind: "modified", oldPath: null }]);
    });
    await loadReview();
    expect(during).toBe("ready");
    // The same files: the same list, so nothing redraws.
    expect(useReview.getState().files).toBe(files);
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

describe("files not to review", () => {
  it("matches names anywhere and paths from the repository root", () => {
    expect(isSkipped("Cargo.lock", DEFAULT_SKIPPED)).toBe(true);
    expect(isSkipped("packages/ui/dist/index.js", DEFAULT_SKIPPED)).toBe(true);
    expect(isSkipped("static/app.min.js", DEFAULT_SKIPPED)).toBe(true);
    expect(isSkipped("src/main.ts", DEFAULT_SKIPPED)).toBe(false);
    expect(isSkipped("db/migrations/001_init.sql", DEFAULT_SKIPPED)).toBe(false);
    expect(isSkipped("Cargo.lock", [])).toBe(false);
  });

  it("gives the agent git pathspecs that leave the same files out", () => {
    expect(excludePathspecs(["yarn.lock", "src/gen/**", "web/out/"])).toEqual([
      "':(exclude,glob)**/yarn.lock'",
      "':(exclude,glob)**/yarn.lock/**'",
      "':(exclude,glob)src/gen/**'",
      "':(exclude,glob)web/out'",
      "':(exclude,glob)web/out/**'",
    ]);
  });

  it("keeps a project's patterns, an empty list included, and goes back to the defaults", () => {
    setSkippedPatterns("/repo", []);
    expect(skippedPatterns("/repo")).toEqual([]);
    expect(skippedPatterns("/other")).toBe(DEFAULT_SKIPPED);
    setSkippedPatterns("/repo", null);
    expect(skippedPatterns("/repo")).toBe(DEFAULT_SKIPPED);
  });
});
