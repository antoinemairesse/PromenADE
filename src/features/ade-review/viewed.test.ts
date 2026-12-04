import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fileAt: vi.fn(), head: new Map<string, string>() }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, vcsFileAt: mocks.fileAt } };
});

import type { ReviewFile } from "./model";
import { contentHash, isViewed, refreshViewed, resetViewed, setViewed, useViewed } from "./viewed";

const file = (rel: string): ReviewFile => ({ path: `/repo/${rel}`, rel, kind: "modified", oldRel: null });

beforeEach(() => {
  localStorage.clear();
  resetViewed();
  mocks.head.clear();
  mocks.head.set("/repo/a.ts", "a v1");
  mocks.head.set("/repo/b.ts", "b v1");
  mocks.fileAt.mockImplementation((path: string, rev: string) =>
    Promise.resolve({ status: "ok", data: rev === "HEAD" ? (mocks.head.get(path) ?? null) : null }),
  );
});
afterEach(() => vi.clearAllMocks());

describe("contentHash", () => {
  it("tells versions apart", () => {
    expect(contentHash("a v1")).toBe(contentHash("a v1"));
    expect(contentHash("a v1")).not.toBe(contentHash("a v2"));
    expect(contentHash("")).toMatch(/^[0-9a-z]+$/);
  });
});

describe("viewed files", () => {
  it("marks and unmarks a file, kept per repository across restarts", async () => {
    await setViewed("/repo", file("a.ts"), true);
    expect(isViewed("a.ts")).toBe(true);
    expect(JSON.parse(localStorage.getItem("promenade.review.viewed:/repo")!)).toEqual({ "a.ts": contentHash("a v1") });

    resetViewed();
    await setViewed("/repo", file("b.ts"), true);
    expect(Object.keys(useViewed.getState().marks).sort()).toEqual(["a.ts", "b.ts"]);

    await setViewed("/repo", file("a.ts"), false);
    await setViewed("/repo", file("b.ts"), false);
    expect(useViewed.getState().marks).toEqual({});
    expect(localStorage.getItem("promenade.review.viewed:/repo")).toBeNull();
  });

  it("stays viewed until a new commit changes the file", async () => {
    await setViewed("/repo", file("a.ts"), true);
    await setViewed("/repo", file("b.ts"), true);
    // Uncommitted edits do not change HEAD: still viewed.
    await refreshViewed("/repo", [file("a.ts"), file("b.ts")]);
    expect(Object.keys(useViewed.getState().marks).sort()).toEqual(["a.ts", "b.ts"]);

    mocks.head.set("/repo/b.ts", "b v2");
    await refreshViewed("/repo", [file("a.ts"), file("b.ts")]);
    expect(Object.keys(useViewed.getState().marks)).toEqual(["a.ts"]);
  });

  it("forgets files no longer in the review", async () => {
    await setViewed("/repo", file("a.ts"), true);
    await refreshViewed("/repo", [file("b.ts")]);
    expect(useViewed.getState().marks).toEqual({});
  });

  it("keeps a mark set while the review was being checked", async () => {
    await setViewed("/repo", file("a.ts"), true);
    let release!: () => void;
    mocks.fileAt.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ status: "ok", data: "a v1" }))),
    );
    const refreshing = refreshViewed("/repo", [file("a.ts"), file("b.ts")]);
    await setViewed("/repo", file("b.ts"), true);
    release();
    await refreshing;
    expect(Object.keys(useViewed.getState().marks).sort()).toEqual(["a.ts", "b.ts"]);
  });
});
