import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fsReadTexts: vi.fn(), vcsFileAt: vi.fn(), vcsDiffHunks: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, ...mocks } };
});

import type { ReviewFile } from "./model";
import { COUNT_CONCURRENCY, countLines, refreshLineStats, resetLineStats, useLineStats } from "./stats";
import { useReview, type ReviewState } from "./store";

const file = (rel: string, kind: ReviewFile["kind"]): ReviewFile => ({ path: `/repo/${rel}`, rel, kind, oldRel: null });

afterEach(() => {
  vi.clearAllMocks();
  resetLineStats();
});

describe("countLines", () => {
  it("counts the lines each file adds and removes against the review base", async () => {
    const files = [
      file("a.py", "modified"),
      file("new.py", "untracked"),
      file("old.py", "deleted"),
      file("gone.py", "modified"),
    ];
    mocks.fsReadTexts.mockResolvedValue({ status: "ok", data: ["x\ny\nz\n", "1\n2\n", null] });
    mocks.vcsFileAt.mockImplementation((path: string) =>
      Promise.resolve({ status: "ok", data: path.endsWith("old.py") ? "a\nb\nc\n" : "x\nold\n" }),
    );
    mocks.vcsDiffHunks.mockResolvedValue([
      { kind: "modified", start: 1, lines: 1, oldStart: 1, oldLines: 1, oldText: "old\n" },
      { kind: "added", start: 2, lines: 1, oldStart: 2, oldLines: 0, oldText: "" },
    ]);
    const s = { ...useReview.getState(), status: "ready", root: "/repo", base: "b", files } as ReviewState;
    expect(await countLines(files, s)).toEqual({
      "/repo/a.py": {
        added: 2,
        removed: 1,
        blocks: [
          { start: 2, end: 2 },
          { start: 3, end: 3 },
        ],
        hash: expect.any(String),
      },
      "/repo/new.py": { added: 2, removed: 0, blocks: [{ start: 1, end: 2 }], hash: expect.any(String) },
      "/repo/old.py": { added: 0, removed: 3, blocks: [], hash: "deleted" },
    });
    expect(mocks.fsReadTexts).toHaveBeenCalledWith(["/repo/a.py", "/repo/new.py", "/repo/gone.py"]);
  });
});

describe("refreshLineStats", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => file(`f${i}.py`, "modified"));
  const ready = (files: ReviewFile[]) =>
    ({ ...useReview.getState(), status: "ready", root: "/repo", base: "b", files }) as ReviewState;

  it("never reads more than a few files against the base at the same time", async () => {
    const files = many(200);
    mocks.fsReadTexts.mockImplementation((paths: string[]) =>
      Promise.resolve({ status: "ok", data: paths.map(() => "x\n") }),
    );
    let running = 0;
    let most = 0;
    mocks.vcsFileAt.mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return { status: "ok", data: "y\n" };
    });
    mocks.vcsDiffHunks.mockResolvedValue([]);
    await refreshLineStats(ready(files));
    expect(most).toBeLessThanOrEqual(COUNT_CONCURRENCY);
    expect(Object.keys(useLineStats.getState().stats)).toHaveLength(200);
  });

  it("does not read a file against the base again while neither changed", async () => {
    const files = many(3);
    mocks.fsReadTexts.mockImplementation((paths: string[]) =>
      Promise.resolve({ status: "ok", data: paths.map(() => "x\n") }),
    );
    mocks.vcsFileAt.mockResolvedValue({ status: "ok", data: "y\n" });
    mocks.vcsDiffHunks.mockResolvedValue([]);
    await refreshLineStats(ready(files));
    expect(mocks.vcsFileAt).toHaveBeenCalledTimes(3);
    await refreshLineStats(ready(files));
    expect(mocks.vcsFileAt).toHaveBeenCalledTimes(3);
  });

  it("stops a count that a newer one replaced", async () => {
    const files = many(400);
    mocks.fsReadTexts.mockImplementation((paths: string[]) =>
      Promise.resolve({ status: "ok", data: paths.map(() => "x\n") }),
    );
    mocks.vcsFileAt.mockResolvedValue({ status: "ok", data: "y\n" });
    mocks.vcsDiffHunks.mockResolvedValue([]);
    const first = refreshLineStats(ready(files));
    const second = refreshLineStats(ready(files.slice(0, 2)));
    await Promise.all([first, second]);
    expect(Object.keys(useLineStats.getState().stats)).toHaveLength(2);
    expect(mocks.vcsFileAt.mock.calls.length).toBeLessThan(100);
  });
});
