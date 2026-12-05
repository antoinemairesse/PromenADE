import { describe, expect, it } from "vitest";
import type { ReviewFile } from "./model";
import { groupFiles, isTestPath, type PlanFile, type ReviewPlan } from "./plan";

const file = (rel: string): ReviewFile => ({ path: `C:/r/${rel}`, rel, kind: "modified", oldRel: null });
const entry = (rel: string, risk: PlanFile["risk"], test = false): PlanFile => ({
  path: `c:/r/${rel}`,
  risk,
  summary: rel,
  focus: null,
  test,
});
const plan = (files: PlanFile[]): ReviewPlan => ({ summary: null, overview: null, risks: [], questions: [], files });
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
