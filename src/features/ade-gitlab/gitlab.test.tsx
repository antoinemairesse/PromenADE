import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  vcsRemotes: vi.fn(),
  glabAvailable: vi.fn(),
  glabApi: vi.fn(),
}));

vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, ...mocks } };
});

import {
  comments,
  gitLabProjectOf,
  newNotePath,
  notesPath,
  openItemsPath,
  parseGitLabRemote,
  reference,
  type GLNote,
} from "./model";
import { GitLabView, since } from "./GitLabView";
import { tanukiCss } from "./index";
import { openItem, postComment, refreshGitLab, resetGitLab, useGitLab } from "./store";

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
const note = (id: number, body: string, system = false): GLNote => ({
  id,
  body,
  author: user,
  created_at: new Date().toISOString(),
  system,
});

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
    expect(notesPath(p, "issue", 3)).toMatch(/^projects\/team%2Fapp\/issues\/3\/notes\?sort=asc/);
    expect(newNotePath(p, "mr", 12)).toBe("projects/team%2Fapp/merge_requests/12/notes");
  });
  it("names merge requests and issues as GitLab does", () => {
    expect(reference("mr", 12)).toBe("!12");
    expect(reference("issue", 3)).toBe("#3");
  });
  it("leaves out system notes", () => {
    expect(comments([note(1, "hi"), note(2, "added 1 commit", true)]).map((n) => n.id)).toEqual([1]);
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
      if (req.method === "POST") return ok(JSON.stringify(note(9, "LGTM")));
      if (req.endpoint.includes("/notes")) return ok(JSON.stringify([note(1, "Looks good"), note(2, "pushed", true)]));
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

  it("looks for the remote again when the window shows and when the IDE gets the focus back", async () => {
    // At startup the repository may not be open yet.
    mocks.vcsRemotes.mockReturnValue(ok([]));
    await refreshGitLab();
    expect(useGitLab.getState().status).toBe("noRemote");
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "git@git.corp.example:team/app.git" }]));
    render(<GitLabView />);
    expect(await screen.findByText("Faster review")).toBeTruthy();
    cleanup();

    mocks.vcsRemotes.mockReturnValue(ok([]));
    await refreshGitLab();
    render(<GitLabView />);
    await waitFor(() => expect(useGitLab.getState().status).toBe("noRemote"));
    mocks.vcsRemotes.mockReturnValue(ok([{ name: "origin", url: "git@git.corp.example:team/app.git" }]));
    fireEvent.focus(window);
    expect(await screen.findByText("Faster review")).toBeTruthy();
  });

  it("opens a merge request with its comments, then posts one", async () => {
    render(<GitLabView />);
    fireEvent.click(await screen.findByText("Faster review"));
    expect(await screen.findByText("Looks good")).toBeTruthy();
    expect(screen.queryByText("pushed")).toBeNull();
    expect(screen.getByText("feat/fast → main")).toBeTruthy();

    fireEvent.change(screen.getByRole("textbox", { name: "Comment" }), { target: { value: "  LGTM " } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(screen.getByText("LGTM")).toBeTruthy());
    expect(mocks.glabApi).toHaveBeenLastCalledWith(null, {
      method: "POST",
      endpoint: "projects/team%2Fapp/merge_requests/12/notes",
      body: JSON.stringify({ body: "LGTM" }),
      paginate: false,
      host: "git.corp.example",
    });
  });

  it("keeps the comment when posting fails", async () => {
    await refreshGitLab();
    await openItem("issue", 3);
    mocks.glabApi.mockReturnValueOnce(
      Promise.resolve({ status: "error", error: { kind: "unavailable", message: "401" } }),
    );
    expect(await postComment("hello")).toBe(false);
    expect(useGitLab.getState().notesError).toBeTruthy();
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
