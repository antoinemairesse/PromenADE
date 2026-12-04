import { describe, expect, it } from "vitest";
import type { ChangedFile, FileStatus, LineHunk } from "@/bindings";
import { adjacentFile, joinPath, lineMarks, reviewFiles, samePath, type ReviewFile } from "./model";

const changed = (path: string, kind: ChangedFile["kind"], oldPath: string | null = null): ChangedFile => ({
  path,
  kind,
  oldPath,
});
const status = (path: string, relPath: string, unstaged: FileStatus["unstaged"]): FileStatus => ({
  path,
  relPath,
  staged: null,
  unstaged,
  renamedFrom: null,
});
const hunk = (h: Partial<LineHunk> & Pick<LineHunk, "kind" | "start" | "lines">): LineHunk => ({
  oldStart: h.start,
  oldLines: 0,
  oldText: "",
  ...h,
});

describe("joinPath", () => {
  it("joins with the root's separator", () => {
    expect(joinPath("/repo", "src/a.ts")).toBe("/repo/src/a.ts");
    expect(joinPath("/repo/", "a.ts")).toBe("/repo/a.ts");
    expect(joinPath("C:\\work\\repo", "src/a.ts")).toBe("C:\\work\\repo\\src\\a.ts");
  });
});

describe("reviewFiles", () => {
  it("lists the changes against the base and the untracked files, sorted, without ignored ones", () => {
    const files = reviewFiles(
      "/repo",
      [changed("src/b.ts", "modified"), changed("src/new.ts", "renamed", "src/old.ts"), changed("x.log", "ignored")],
      [
        status("/repo/src/a.ts", "src/a.ts", "untracked"),
        status("/repo/src/b.ts", "src/b.ts", "modified"),
        status("/repo/src/c.ts", "src/c.ts", null),
      ],
    );
    expect(files).toEqual([
      { path: "/repo/src/a.ts", rel: "src/a.ts", kind: "untracked", oldRel: null },
      { path: "/repo/src/b.ts", rel: "src/b.ts", kind: "modified", oldRel: null },
      { path: "/repo/src/new.ts", rel: "src/new.ts", kind: "renamed", oldRel: "src/old.ts" },
    ]);
  });

  it("keeps the diff's entry when a file is also in the status", () => {
    const files = reviewFiles("/repo", [changed("a.ts", "added")], [status("/repo/a.ts", "a.ts", "untracked")]);
    expect(files.map((f) => f.kind)).toEqual(["added"]);
  });
});

describe("adjacentFile", () => {
  const files: ReviewFile[] = ["a", "b", "c"].map((n) => ({ path: `/r/${n}`, rel: n, kind: "modified", oldRel: null }));

  it("steps through the files and wraps around", () => {
    expect(adjacentFile(files, "/r/a", 1)?.rel).toBe("b");
    expect(adjacentFile(files, "/r/c", 1)?.rel).toBe("a");
    expect(adjacentFile(files, "/r/a", -1)?.rel).toBe("c");
  });

  it("starts at an end from a file outside the review", () => {
    expect(adjacentFile(files, "/r/other", 1)?.rel).toBe("a");
    expect(adjacentFile(files, null, -1)?.rel).toBe("c");
    expect(adjacentFile([], "/r/a", 1)).toBeNull();
  });
});

describe("samePath", () => {
  it("ignores the separator and a Windows drive's letter case", () => {
    expect(samePath("C:\\Repo\\a.ts", "c:/repo/a.ts")).toBe(true);
    expect(samePath("/repo/A.ts", "/repo/a.ts")).toBe(false);
  });
});

describe("lineMarks", () => {
  it("marks added and modified lines and keeps the removed text where it was", () => {
    const marks = lineMarks([
      hunk({ kind: "added", start: 0, lines: 2 }),
      hunk({ kind: "modified", start: 5, lines: 1, oldLines: 2, oldText: "old one\nold two\n" }),
      hunk({ kind: "deleted", start: 9, lines: 0, oldLines: 1, oldText: "gone\r\n" }),
    ]);
    expect(marks).toEqual({
      added: [0, 1],
      modified: [5],
      removals: [
        { line: 5, lines: ["old one", "old two"] },
        { line: 9, lines: ["gone"] },
      ],
    });
  });

  it("keeps an empty removed line", () => {
    expect(lineMarks([hunk({ kind: "deleted", start: 3, lines: 0, oldLines: 1, oldText: "\n" })]).removals).toEqual([
      { line: 3, lines: [""] },
    ]);
  });
});
