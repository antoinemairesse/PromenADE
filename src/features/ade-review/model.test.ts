import { describe, expect, it } from "vitest";
import type { ChangedFile, FileStatus, LineHunk } from "@/bindings";
import { adjacentFile, inlineDiff, joinPath, lineMarks, reviewFiles, samePath, type ReviewFile } from "./model";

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

  it("leaves out the IDE's own files", () => {
    const files = reviewFiles(
      "/repo",
      [changed(".openidea/workspace.toml", "modified"), changed("a.ts", "modified")],
      [status("/repo/.openidea/.gitignore", ".openidea/.gitignore", "untracked")],
    );
    expect(files.map((f) => f.rel)).toEqual(["a.ts"]);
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

describe("inlineDiff", () => {
  it("shows a small change within the line: removed text first, then what replaced it", () => {
    expect(inlineDiff("return total;", "return sum;", 4)).toEqual({
      line: 4,
      inserted: [[7, 10]],
      removed: [{ at: 7, text: "total" }],
    });
  });

  it("handles pure insertions and pure removals", () => {
    expect(inlineDiff("foo(a)", "foo(a, b)")).toEqual({ line: 0, inserted: [[5, 8]], removed: [] });
    expect(inlineDiff("foo(a, b)", "foo(a)")).toEqual({ line: 0, inserted: [], removed: [{ at: 5, text: ", b" }] });
  });

  it("gives up on lines with too little in common", () => {
    expect(inlineDiff("const total = items.length;", "throw new Error(message);")).toBeNull();
  });
});

describe("lineMarks", () => {
  const text = (lines: Record<number, string>) => (n: number) => lines[n] ?? "";

  it("marks added lines and keeps text removed outright above the line it preceded", () => {
    const marks = lineMarks(
      [
        hunk({ kind: "added", start: 0, lines: 2 }),
        hunk({ kind: "deleted", start: 9, lines: 0, oldLines: 1, oldText: "gone\r\n" }),
      ],
      text({}),
    );
    expect(marks).toEqual({ added: [0, 1], modified: [], inline: [], removals: [{ line: 9, lines: ["gone"] }] });
  });

  it("shows a modified line's change inline, without repeating the line", () => {
    const marks = lineMarks(
      [hunk({ kind: "modified", start: 5, lines: 1, oldLines: 1, oldText: "return total;\n" })],
      text({ 5: "return sum;" }),
    );
    expect(marks.modified).toEqual([5]);
    expect(marks.removals).toEqual([]);
    expect(marks.inline).toEqual([{ line: 5, inserted: [[7, 10]], removed: [{ at: 7, text: "total" }] }]);
  });

  it("shows above the lines too different to read inline, and the extra old lines", () => {
    const marks = lineMarks(
      [
        hunk({
          kind: "modified",
          start: 2,
          lines: 2,
          oldLines: 3,
          oldText: "let a = 1;\nconst total = items.length;\nextra();\n",
        }),
      ],
      text({ 2: "let a = 2;", 3: "throw new Error(message);" }),
    );
    expect(marks.modified).toEqual([2, 3]);
    expect(marks.inline.map((c) => c.line)).toEqual([2]);
    expect(marks.removals).toEqual([{ line: 2, lines: ["const total = items.length;", "extra();"] }]);
  });

  it("marks the new lines a modification added past the old ones", () => {
    const marks = lineMarks(
      [hunk({ kind: "modified", start: 0, lines: 2, oldLines: 1, oldText: "a();\n" })],
      text({ 0: "a(1);", 1: "b();" }),
    );
    expect(marks.modified).toEqual([0]);
    expect(marks.added).toEqual([1]);
  });
});
