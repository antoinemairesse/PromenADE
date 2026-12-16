import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  vcsRemotes: vi.fn(),
  glabAvailable: vi.fn(),
  glabApi: vi.fn(),
  openInput: vi.fn(),
}));

vi.mock("@/workbench/contributions", async (original) => {
  const real = await original<typeof import("@/workbench/contributions")>();
  const editor = { openInput: mocks.openInput };
  return { ...real, editorService: () => editor, maybeEditorService: () => editor };
});

vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, ...mocks } };
});

import { gitLabProjectOf, itemsPath, openItemsPath, parseGitLabRemote, PER_PAGE, reference } from "./model";
import { GitLabView, since } from "./GitLabView";
import { tanukiCss } from "./index";
import {
  AUTO_REFRESH_EVERY,
  mergeRequestOfBranch,
  refreshGitLab,
  resetGitLab,
  setFilter,
  setSearch,
  useGitLab,
} from "./store";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const user = { name: "Ada", username: "ada" };
const mr = {
  iid: 12,
  title: "Faster review",
  description: "Makes it **fast**",
  state: "opened",
  author: user,
  source_branch: "feat/fast",
  target_branch: "main",
  web_url: "https://git.corp.example/team/app/-/merge_requests/12",
  updated_at: new Date().toISOString(),
  user_notes_count: 1,
};
const issue = { ...mr, iid: 3, title: "Crash on start", labels: [] };
describe("GitLab remotes", () => {
  it("reads a self-hosted project from HTTPS and SSH remotes", () => {
    expect(parseGitLabRemote("https://git.corp.example/team/sub/app.git")).toEqual({
      host: "git.corp.example",
      path: "team/sub/app",
    });
    expect(parseGitLabRemote("https://user@git.corp.example:8443/team/app")).toEqual({
      host: "git.corp.example:8443",
      path: "team/app",
    });
    expect(parseGitLabRemote("git@git.corp.example:team/app.git")).toEqual({
      host: "git.corp.example",
      path: "team/app",
    });
    expect(parseGitLabRemote("ssh://git@git.corp.example:2222/team/app.git")).toEqual({
      host: "git.corp.example",
      path: "team/app",
    });
  });

  it("leaves out other forges and paths without a namespace", () => {
    expect(parseGitLabRemote("https://github.com/a/b.git")).toBeNull();
    expect(parseGitLabRemote("git@github.com:a/b.git")).toBeNull();
    expect(parseGitLabRemote("https://git.corp.example/app.git")).toBeNull();
    expect(parseGitLabRemote("/home/me/repo")).toBeNull();
  });

  it("prefers origin", () => {
    const p = gitLabProjectOf([
      { name: "fork", url: "git@gitlab.com:me/app.git" },
      { name: "origin", url: "https://git.corp.example/team/app.git" },
    ]);
    expect(p).toEqual({ host: "git.corp.example", path: "team/app", remote: "origin" });
  });
});

describe("GitLab API paths", () => {
  const p = { host: "h", path: "team/app", remote: "origin" };
  it("addresses the project by its encoded path", () => {
    expect(openItemsPath(p, "mr")).toBe(
      "projects/team%2Fapp/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=50",
    );
  });
  it("asks the instance for a searched, filtered page", () => {
    expect(itemsPath(p, "mr", { search: "retry webhooks", filter: "reviewer", userId: 7, page: 3 })).toBe(
      "projects/team%2Fapp/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=50&page=3" +
        "&search=retry%20webhooks&reviewer_id=7",
    );
    expect(itemsPath(p, "issue", { filter: "assignee", userId: 7 })).toContain("&assignee_id=7");
    expect(itemsPath(p, "mr", { filter: "author", userId: 7 })).toContain("&author_id=7");
    // Issues have no reviewers; a filter without the user's id asks for everything.
    expect(itemsPath(p, "issue", { filter: "reviewer", userId: 7 })).not.toContain("reviewer");
    expect(itemsPath(p, "mr", { filter: "author", userId: null })).not.toContain("author");
    expect(itemsPath(p, "mr", { search: "   " })).not.toContain("search");
  });
  it("names merge requests and issues as GitLab does", () => {
    expect(reference("mr", 12)).toBe("!12");
    expect(reference("issue", 3)).toBe("#3");
  });
  it("says how long ago", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(since("2026-12-05T11:59:30Z", now)).toBe("now");
    expect(since("2026-12-05T09:00:00Z", now)).toBe("3h ago");
    expect(since("not a date", now)).toBe("");
  });
});

describe("GitLab window", () => {
  beforeEach(() => {
    resetGitLab();
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "git@git.corp.example:team/app.git" }]));
    mocks.glabAvailable.mockReturnValue(ok(true));
    mocks.glabApi.mockImplementation((_repo: unknown, req: { endpoint: string; method: string }) => {
      return ok(JSON.stringify(req.endpoint.includes("merge_requests") ? [mr] : [issue]));
    });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("loads the open merge requests and issues of the instance", async () => {
    await refreshGitLab();
    const s = useGitLab.getState();
    expect(s.status).toBe("ready");
    expect(s.items.mr.map((i) => i.iid)).toEqual([12]);
    expect(s.items.issue.map((i) => i.iid)).toEqual([3]);
    expect(mocks.glabApi).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ method: "GET", host: "git.corp.example" }),
    );
  });

  it("explains how to set up glab when it is missing", async () => {
    mocks.glabAvailable.mockReturnValue(ok(false));
    render(<GitLabView />);
    expect(await screen.findByText("glab auth login --hostname git.corp.example")).toBeTruthy();
    expect(mocks.glabApi).not.toHaveBeenCalled();
  });

  it("says so when the project is not on GitLab", async () => {
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "https://github.com/a/b.git" }]));
    await refreshGitLab();
    expect(useGitLab.getState().status).toBe("noRemote");
  });

  it("looks for the remote again when the window shows and on focus, at most once a minute", async () => {
    let now = Date.parse("2026-12-05T12:00:00Z");
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      // At startup the repository may not be open yet.
      mocks.vcsRemotes.mockReturnValue(ok([]));
      await refreshGitLab();
      expect(useGitLab.getState().status).toBe("noRemote");
      mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "git@git.corp.example:team/app.git" }]));
      // Just looked: neither the window showing nor the focus asks again yet.
      render(<GitLabView />);
      fireEvent.focus(window);
      expect(mocks.vcsRemotes).toHaveBeenCalledTimes(1);

      now += AUTO_REFRESH_EVERY + 1;
      fireEvent.focus(window);
      expect(await screen.findByText("Faster review")).toBeTruthy();
      expect(mocks.vcsRemotes).toHaveBeenCalledTimes(2);

      // Once the lists are there, the focus does not load them again.
      now += AUTO_REFRESH_EVERY + 1;
      fireEvent.focus(window);
      expect(mocks.vcsRemotes).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the project while the remote is the same, so open tabs do not load again", async () => {
    await refreshGitLab();
    const first = useGitLab.getState().project;
    await refreshGitLab();
    expect(useGitLab.getState().project).toBe(first);
  });

  it("searches on the instance once the typing pauses", async () => {
    vi.useFakeTimers();
    try {
      await refreshGitLab();
      mocks.glabApi.mockClear();
      setSearch("fa");
      setSearch("fast");
      expect(mocks.glabApi).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(400);
      const endpoints = mocks.glabApi.mock.calls.map((c) => (c[1] as { endpoint: string }).endpoint);
      expect(endpoints).toHaveLength(2);
      expect(endpoints.every((e) => e.includes("&search=fast"))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("filters on the signed-in user, asked for once", async () => {
    mocks.glabApi.mockImplementation((_repo: unknown, req: { endpoint: string }) =>
      ok(
        JSON.stringify(
          req.endpoint === "user" ? { id: 42, ...user } : req.endpoint.includes("merge_requests") ? [mr] : [issue],
        ),
      ),
    );
    await refreshGitLab();
    setFilter("mr", "reviewer");
    await vi.waitFor(() => expect(useGitLab.getState().listLoading.mr).toBe(false));
    setFilter("mr", "assignee");
    await vi.waitFor(() => expect(useGitLab.getState().listLoading.mr).toBe(false));
    const endpoints = mocks.glabApi.mock.calls.map((c) => (c[1] as { endpoint: string }).endpoint);
    expect(endpoints.filter((e) => e === "user")).toHaveLength(1);
    expect(endpoints.some((e) => e.includes("merge_requests") && e.includes("&reviewer_id=42"))).toBe(true);
    expect(endpoints.some((e) => e.includes("merge_requests") && e.includes("&assignee_id=42"))).toBe(true);
    expect(useGitLab.getState().me?.username).toBe("ada");
  });

  it("loads one more page at a time, until a page is not full", async () => {
    const page = (n: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...mr, iid: n * 1000 + i, title: `MR ${n}.${i}` }));
    mocks.glabApi.mockImplementation((_repo: unknown, req: { endpoint: string }) => {
      if (!req.endpoint.includes("merge_requests")) return ok(JSON.stringify([issue]));
      const n = Number(/&page=(\d+)/.exec(req.endpoint)?.[1] ?? 1);
      return ok(JSON.stringify(page(n, n === 1 ? PER_PAGE : 3)));
    });
    render(<GitLabView />);
    expect(await screen.findByText("MR 1.0")).toBeTruthy();
    expect(screen.getByText(`${PER_PAGE}+`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("MR 2.2")).toBeTruthy();
    expect(useGitLab.getState().items.mr).toHaveLength(PER_PAGE + 3);
    expect(useGitLab.getState().more.mr).toBe(false);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    // Never the whole list at once.
    expect(mocks.glabApi.mock.calls.every((c) => !(c[1] as { paginate: boolean }).paginate)).toBe(true);
  });

  it("offers the quick filters of each list", async () => {
    render(<GitLabView />);
    await screen.findByText("Faster review");
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "All",
      "Mine",
      "Assigned to me",
      "Review requested",
    ]);
    fireEvent.click(screen.getByRole("tab", { name: /Issues/ }));
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["All", "Mine", "Assigned to me"]);
  });

  it("opens a merge request in an editor tab, like a file", async () => {
    render(<GitLabView />);
    fireEvent.click(await screen.findByText("Faster review"));
    expect(mocks.openInput).toHaveBeenCalledWith(
      {
        kind: "promenade.gitlab.item",
        key: "promenade.gitlab.item:mr:12",
        data: { kind: "mr", iid: 12, title: "Faster review" },
      },
      { focus: true },
    );
  });
});

describe("The merge request of a branch", () => {
  beforeEach(() => {
    resetGitLab();
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "git@git.corp.example:team/app.git" }]));
    mocks.glabAvailable.mockReturnValue(ok(true));
    mocks.glabApi.mockImplementation(() => ok(JSON.stringify([mr])));
  });
  afterEach(() => vi.clearAllMocks());

  it("finds the open merge request of the branch, from the remote when the window has no project", async () => {
    expect(await mergeRequestOfBranch("feat/fast")).toEqual({
      iid: 12,
      targetBranch: "main",
      webUrl: "https://git.corp.example/team/app/-/merge_requests/12",
    });
    expect(mocks.glabApi).toHaveBeenCalledWith(null, {
      method: "GET",
      endpoint: "projects/team%2Fapp/merge_requests?state=opened&source_branch=feat%2Ffast&per_page=1",
      body: null,
      paginate: false,
      host: "git.corp.example",
      binary: false,
    });
  });

  it("is null without a merge request, a GitLab remote or glab, and on errors", async () => {
    mocks.glabApi.mockImplementation(() => ok("[]"));
    expect(await mergeRequestOfBranch("feat/fast")).toBeNull();
    mocks.glabApi.mockImplementation(() => Promise.resolve({ status: "error" as const, error: { message: "401" } }));
    expect(await mergeRequestOfBranch("feat/fast")).toBeNull();
    mocks.glabApi.mockImplementation(() => Promise.reject(new Error("no glab")));
    expect(await mergeRequestOfBranch("feat/fast")).toBeNull();
    mocks.glabAvailable.mockReturnValue(ok(false));
    expect(await mergeRequestOfBranch("feat/fast")).toBeNull();
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "https://github.com/a/b.git" }]));
    expect(await mergeRequestOfBranch("feat/fast")).toBeNull();
  });
});

describe("GitLab window button", () => {
  it("shows the tanuki in GitLab's orange, only on its own button", () => {
    const css = tanukiCss();
    expect(css).toContain('[data-stripe-button="promenade.gitlab"] svg');
    expect(css).toContain(encodeURIComponent('fill="#FC6D26"'));
    expect(css).not.toMatch(/^\[data-stripe-button\]/m);
  });
});
