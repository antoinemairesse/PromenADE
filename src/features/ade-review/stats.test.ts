import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fsReadTexts: vi.fn(), vcsFileAt: vi.fn(), vcsDiffHunks: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, ...mocks } };
});

import type { ReviewFile } from "./model";
import { countLines } from "./stats";
import { useReview, type ReviewState } from "./store";

const file = (rel: string, kind: ReviewFile["kind"]): ReviewFile => ({ path: `/repo/${rel}`, rel, kind, oldRel: null });

afterEach(() => vi.clearAllMocks());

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
      },
      "/repo/new.py": { added: 2, removed: 0, blocks: [{ start: 1, end: 2 }] },
      "/repo/old.py": { added: 0, removed: 3, blocks: [] },
    });
    expect(mocks.fsReadTexts).toHaveBeenCalledWith(["/repo/a.py", "/repo/new.py", "/repo/gone.py"]);
  });
});
