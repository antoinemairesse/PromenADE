import { describe, expect, it } from "vitest";
import type { ReviewFile } from "./model";
import { groupFiles, isTestPath, mergePlan, scoreLevel, type PlanFile, type ReviewPlan } from "./plan";

const file = (rel: string): ReviewFile => ({ path: `C:/r/${rel}`, rel, kind: "modified", oldRel: null });
const entry = (rel: string, risk: PlanFile["risk"], test = false): PlanFile => ({
  path: `c:/r/${rel}`,
  risk,
  summary: rel,
  focus: null,
  test,
});
const plan = (files: PlanFile[]): ReviewPlan => ({ summary: null, overview: null, risks: [], files });
const names = (list: { file: ReviewFile; step: number | null }[]) =>
  list.map((p) => (p.step ? `${p.step}:${p.file.rel}` : p.file.rel));

describe("groupFiles", () => {
  it("keeps the review's order without a plan, the tests apart and last", () => {
    const files = ["tests/test_a.py", "a.py", "b.py", "src/c.spec.ts"].map(file);
    const g = groupFiles(files, null);
    expect(names(g.code)).toEqual(["a.py", "b.py"]);
    expect(names(g.tests)).toEqual(["tests/test_a.py", "src/c.spec.ts"]);
    expect(g.trivial).toEqual([]);
  });

  it("follows the plan's order, numbers the steps, folds the trivial files, tests last", () => {
    const files = ["a", "b", "c", "d", "e", "t"].map(file);
    const g = groupFiles(
      files,
      plan([
        entry("d", "high"),
        entry("t", "low", true),
        entry("a", "trivial"),
        entry("b", "low"),
        entry("e", "medium"),
      ]),
    );
    expect(names(g.code)).toEqual(["1:d", "2:b", "3:e", "c"]);
    expect(names(g.trivial)).toEqual(["a"]);
    expect(names(g.tests)).toEqual(["4:t"]);
  });
});

describe("isTestPath", () => {
  it("knows the usual test places and names", () => {
    for (const p of [
      "tests/test_auth.py",
      "shop/tests.py".replace("tests.py", "tests/x.py"),
      "app/test_models.py",
      "pkg/auth_test.go",
      "src/a.test.tsx",
      "src/b.spec.js",
      "src/test/java/OrderServiceTest.java",
      "OrderIT.java",
      "__tests__/x.js",
    ])
      expect(isTestPath(p), p).toBe(true);
    for (const p of ["shop/auth.py", "src/testing.ts", "contest.py", "src/Tester.java"])
      expect(isTestPath(p), p).toBe(false);
  });
});

describe("mergePlan", () => {
  it("changes only what an update gives, the files merged by path in the new order", () => {
    const before: ReviewPlan = {
      summary: "First take",
      overview: null,
      risks: [{ text: "Slow", path: null, line: null }],
      files: [entry("a.py", "high"), entry("b.py", "low"), entry("c.py", "trivial")],
    };
    const after = mergePlan(before, {
      overview: "## How",
      files: [
        { path: "C:/R/b.py", score: 8 },
        { path: "c:/r/a.py", score: 3, focus: "the retries" },
      ],
    });
    expect(after.summary).toBe("First take");
    expect(after.overview).toBe("## How");
    expect(after.risks).toEqual(before.risks);
    expect(after.files.map((f) => [f.path, f.risk, f.score, f.focus])).toEqual([
      ["c:/r/b.py", "low", 8, null],
      ["c:/r/a.py", "high", 3, "the retries"],
      ["c:/r/c.py", "trivial", undefined, null],
    ]);
  });

  it("needs a risk and a summary for a file new to the plan", () => {
    expect(() => mergePlan(null, { files: [{ path: "/r/new.py", score: 5 }] })).toThrow("needs a risk and a summary");
    expect(mergePlan(null, { files: [{ path: "/r/new.py", risk: "low", summary: "x" }] }).files).toEqual([
      { path: "/r/new.py", risk: "low", summary: "x", focus: null, test: false },
    ]);
  });
});

describe("scoreLevel", () => {
  it("reads a mark out of 10 as poor, fair or good", () => {
    expect([1, 4, 5, 7, 8, 10].map(scoreLevel)).toEqual(["low", "low", "mid", "mid", "high", "high"]);
  });
});
