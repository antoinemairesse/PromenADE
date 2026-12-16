import { describe, expect, it } from "vitest";
import { commentMessage, draftsMessage, relativeTo, sessionFor } from "./model";

type Task = Parameters<typeof sessionFor>[0] extends Iterable<infer T> ? T : never;
const task = (id: string, cwd: string, updatedMs: number, status: Task["status"] = "ready"): Task => ({
  id,
  title: id,
  status,
  cwd,
  updatedMs,
});

describe("relativeTo", () => {
  it("gives the path inside the folder, whatever the separators", () => {
    expect(relativeTo("/repo", "/repo/src/a.ts")).toBe("src/a.ts");
    expect(relativeTo("C:\\Work\\repo\\", "c:/Work/repo/src/a.ts")).toBe("src/a.ts");
    expect(relativeTo("/repo", "/repository/a.ts")).toBeNull();
    expect(relativeTo("/repo", "/repo")).toBeNull();
  });
});

describe("sessionFor", () => {
  it("picks the session of the worktree holding the file over one at the project root", () => {
    const tasks = [task("root", "/repo", 30), task("wt", "/repo/.worktrees/feat", 10)];
    expect(sessionFor(tasks, "/repo/.worktrees/feat/src/a.ts")?.id).toBe("wt");
    expect(sessionFor(tasks, "/repo/src/a.ts")?.id).toBe("root");
  });

  it("prefers the most recently active session of a folder, and skips archived ones", () => {
    const tasks = [task("old", "/repo", 10), task("new", "/repo", 20), task("gone", "/repo", 30, "archived")];
    expect(sessionFor(tasks, "/repo/a.ts")?.id).toBe("new");
  });

  it("finds none for a file outside every session's folder", () => {
    expect(sessionFor([task("a", "/repo", 1)], "/other/a.ts")).toBeNull();
  });
});

describe("commentMessage", () => {
  it("quotes the file, the lines and the code, then the comment", () => {
    expect(commentMessage({ rel: "src/a.ts", from: 3, to: 4, code: "a();\nb();" }, "  Rename b  ")).toBe(
      "Review comment on `src/a.ts` lines 3-4:\n\n```\na();\nb();\n```\n\nRename b",
    );
    expect(commentMessage({ rel: "a.ts", from: 7, to: 7, code: "x" }, "why?")).toContain("`a.ts` line 7:");
  });

  it("keeps a code fence in the code from closing the quote, and shortens long code", () => {
    expect(commentMessage({ rel: "a.md", from: 1, to: 1, code: "```js" }, "c")).toContain("````\n```js\n````");
    const long = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n");
    const message = commentMessage({ rel: "a", from: 1, to: 50, code: long }, "c");
    expect(message).toContain("l39\n… (10 more lines)");
    expect(message).not.toContain("l40");
  });
});

describe("draftsMessage", () => {
  it("sends a single comment as is, and numbers several in file and line order", () => {
    const one = { rel: "a.ts", from: 1, to: 1, code: "x", text: "fix" };
    expect(draftsMessage([one])).toBe(commentMessage(one, "fix"));
    const message = draftsMessage([{ ...one, from: 9, text: "second" }, { ...one, rel: "0.ts", text: "first" }, one]);
    expect(message.startsWith("Review comments (3). Address each one:\n\n## 1. Review comment on `0.ts`")).toBe(true);
    expect(message.indexOf("first")).toBeLessThan(message.indexOf("fix"));
    expect(message.indexOf("fix")).toBeLessThan(message.indexOf("second"));
  });
});

describe("clipCode", () => {
  it("keeps the first lines of long code with how many more there were, once", async () => {
    const { clipCode, MAX_CODE_LINES } = await import("./model");
    const code = Array.from({ length: 100 }, (_, i) => `l${i}`).join("\n");
    const clipped = clipCode(code);
    expect(clipped.split("\n")).toHaveLength(MAX_CODE_LINES + 1);
    expect(clipped.endsWith(`… (${100 - MAX_CODE_LINES} more lines)`)).toBe(true);
    expect(clipCode(clipped)).toBe(clipped);
    expect(clipCode("a\nb")).toBe("a\nb");
  });
});
