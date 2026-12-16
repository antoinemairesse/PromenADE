import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  glabApi: vi.fn(),
  openInput: vi.fn(),
  openFile: vi.fn(),
}));

vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, glabApi: mocks.glabApi } };
});
vi.mock("@/workbench/contributions", async (original) => {
  const real = await original<typeof import("@/workbench/contributions")>();
  const editor = { openInput: mocks.openInput, openFile: mocks.openFile };
  return { ...real, editorService: () => editor, maybeEditorService: () => editor };
});

import { loadMarkdown } from "@/editor/lsp/markdown";
import {
  diffSnippet,
  groupAwards,
  itemOfUrl,
  LABEL_FALLBACK,
  labelColors,
  labelText,
  linkReferences,
  parseDiff,
  paths,
  scopedLabel,
  stagesOf,
  type GLPosition,
} from "./item";
import { ItemPage } from "./ItemPage";
import { useGitLabItems } from "./itemStore";
import { useGitLab } from "./store";

const project = { host: "gitlab.com", path: "acme/shop", remote: "origin" };
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const ada = { name: "Ada Lovelace", username: "ada" };
const bob = { name: "Bob", username: "bob" };

describe("GitLab Markdown", () => {
  it("links issues, merge requests and users, outside code", () => {
    const text = "Fixes #12 (see !3), thanks @ada :tada:\n\n`#4 in code`\n\n```\n!5\n```";
    expect(linkReferences(text, project)).toBe(
      "Fixes [#12](https://gitlab.com/acme/shop/-/issues/12) (see [!3](https://gitlab.com/acme/shop/-/merge_requests/3)), " +
        "thanks [@ada](https://gitlab.com/ada) 🎉\n\n`#4 in code`\n\n```\n!5\n```",
    );
  });

  it("keeps uploaded images relative (loaded through glab) and makes uploaded files absolute", () => {
    expect(linkReferences("![shot](/uploads/abc/shot.png) [log](/uploads/def/ci.log)", project)).toBe(
      "![shot](/uploads/abc/shot.png) [log](https://gitlab.com/acme/shop/uploads/def/ci.log)",
    );
  });

  it("opens the project's own links in tabs", () => {
    expect(itemOfUrl(project, "https://gitlab.com/acme/shop/-/merge_requests/3#note_1")).toEqual({
      kind: "mr",
      iid: 3,
    });
    expect(itemOfUrl(project, "https://gitlab.com/acme/shop/-/issues/12")).toEqual({ kind: "issue", iid: 12 });
    expect(itemOfUrl(project, "https://gitlab.com/other/repo/-/issues/12")).toBeNull();
  });
});

describe("GitLab threads and CI", () => {
  const diff = "@@ -1,3 +1,4 @@\n a\n-b\n+B\n+C\n c\n";
  const at = (line: Partial<GLPosition>): GLPosition => ({
    base_sha: "b",
    start_sha: "s",
    head_sha: "h",
    old_path: "f.py",
    new_path: "f.py",
    old_line: null,
    new_line: null,
    ...line,
  });

  it("numbers the diff lines in both files", () => {
    expect(parseDiff(diff).map((l) => `${l.kind}${l.old ?? "-"}/${l.new ?? "-"}`)).toEqual([
      " 1/1",
      "-2/-",
      "+-/2",
      "+-/3",
      " 3/4",
    ]);
  });

  it("shows the commented line with the lines above it", () => {
    const lines = parseDiff(diff);
    expect(diffSnippet(lines, at({ new_line: 3 }), 2)?.map((l) => l.text)).toEqual(["b", "B", "C"]);
    expect(diffSnippet(lines, at({ old_line: 2 }), 1)?.map((l) => l.text)).toEqual(["a", "b"]);
    expect(diffSnippet(lines, at({ new_line: 40 }))).toBeNull();
  });

  it("groups the jobs by stage and the emojis by name", () => {
    const job = (id: number, stage: string) => ({ id, name: `j${id}`, stage, status: "success", web_url: "" });
    expect(stagesOf([job(3, "test"), job(1, "lint"), job(2, "test")]).map((s) => [s.stage, s.jobs.length])).toEqual([
      ["lint", 1],
      ["test", 2],
    ]);
    const awards = [
      { id: 1, name: "thumbsup", user: ada },
      { id: 2, name: "tada", user: bob },
      { id: 3, name: "thumbsup", user: bob },
    ];
    const groups = groupAwards(awards, "bob");
    expect(groups.map((g) => [g.name, g.users.length, g.mine?.id])).toEqual([
      ["thumbsup", 2, 3],
      ["tada", 1, 2],
    ]);
  });

  it("writes dark text on light labels", () => {
    expect(labelText("#f0ad4e")).toBe("#1f1f1f");
    expect(labelText("#6f42c1")).toBe("#fff");
    expect(labelText("#fff")).toBe("#1f1f1f");
    expect(labelText("#000")).toBe("#fff");
    expect(labelText("#00b140")).toBe("#1f1f1f");
    expect(labelText("not a colour")).toBe("#fff");
  });

  it("keeps a label readable when GitLab's colours are missing or bad", () => {
    expect(labelColors({ color: "#ffecdb", text_color: "#333333" })).toEqual({
      background: "#ffecdb",
      color: "#333333",
    });
    expect(labelColors({ color: "#ffecdb" })).toEqual({ background: "#ffecdb", color: "#1f1f1f" });
    expect(labelColors({ color: "javascript:x", text_color: "red; x" })).toEqual({
      background: LABEL_FALLBACK,
      color: "#fff",
    });
    expect(labelColors(undefined)).toEqual({ background: LABEL_FALLBACK, color: "#fff" });
  });

  it("splits scoped labels", () => {
    expect(scopedLabel("priority::high")).toEqual({ scope: "priority", value: "high" });
    expect(scopedLabel("workflow::in review::qa")).toEqual({ scope: "workflow::in review", value: "qa" });
    expect(scopedLabel("bug")).toBeNull();
    expect(scopedLabel("::x")).toBeNull();
  });
});

describe("Merge request tab", () => {
  const now = new Date().toISOString();
  const details = {
    iid: 1,
    title: "Retry failed merchant webhooks",
    description: "Closes #1\n\n![graph](/uploads/abc/graph.png)",
    state: "opened",
    author: ada,
    assignees: [ada],
    reviewers: [],
    labels: ["webhooks"],
    web_url: "https://gitlab.com/acme/shop/-/merge_requests/1",
    created_at: now,
    updated_at: now,
    source_branch: "feature/retries",
    target_branch: "main",
    head_pipeline: { id: 77, status: "failed", web_url: "https://gitlab.com/p/77" },
    detailed_merge_status: "mergeable",
  };
  const position = {
    base_sha: "b",
    start_sha: "b",
    head_sha: "h",
    old_path: "src/w.py",
    new_path: "src/w.py",
    old_line: null,
    new_line: 3,
  };
  const discussions = [
    {
      id: "d1",
      individual_note: false,
      notes: [
        {
          id: 10,
          body: "This **blocks** the worker",
          author: bob,
          created_at: now,
          system: false,
          type: "DiffNote",
          position,
          resolvable: true,
          resolved: false,
        },
        { id: 11, body: "Fair point", author: ada, created_at: now, system: false, resolvable: true, resolved: false },
      ],
    },
    {
      id: "d2",
      individual_note: true,
      notes: [{ id: 12, body: "added 1 commit", author: ada, created_at: now, system: true }],
    },
  ];
  let approved = false;

  beforeEach(async () => {
    await loadMarkdown();
    approved = false;
    useGitLab.setState({ status: "ready", project });
    useGitLabItems.setState({ items: {}, me: null, labels: {}, files: {}, uploads: {} });
    mocks.glabApi.mockImplementation((_repo: unknown, req: { method: string; endpoint: string; binary?: boolean }) => {
      const e = req.endpoint;
      if (req.binary) return ok("iVBORw0KGgo=");
      if (req.method === "POST" && e.endsWith("/approve")) {
        approved = true;
        return ok("{}");
      }
      if (req.method !== "GET") return ok("{}");
      if (e === "user") return ok(JSON.stringify(ada));
      if (e.includes("with_labels_details"))
        return ok(JSON.stringify([{ ...details, labels: [{ name: "webhooks", color: "#f0ad4e" }] }]));
      if (e.includes("/discussions")) return ok(JSON.stringify(discussions));
      if (e.includes("/notes/10/award_emoji")) return ok(JSON.stringify([{ id: 5, name: "thumbsup", user: bob }]));
      if (e.includes("award_emoji")) return ok("[]");
      if (e.endsWith("/approvals"))
        return ok(
          JSON.stringify({
            approved,
            approvals_required: 0,
            approvals_left: 0,
            approved_by: approved ? [{ user: ada }] : [],
            user_has_approved: approved,
            user_can_approve: !approved,
          }),
        );
      if (e.includes("/pipelines/77/jobs"))
        return ok(
          JSON.stringify([
            { id: 2, name: "test", stage: "test", status: "success", web_url: "" },
            { id: 1, name: "lint", stage: "lint", status: "failed", web_url: "" },
          ]),
        );
      if (e.includes("/diffs"))
        return ok(
          JSON.stringify([
            { old_path: "src/w.py", new_path: "src/w.py", diff: "@@ -1,2 +1,3 @@\n a\n b\n+self.sleep(delay)\n" },
          ]),
        );
      if (e.includes("/closes_issues"))
        return ok(JSON.stringify([{ iid: 1, title: "Webhooks are lost", state: "opened", web_url: "" }]));
      return ok(JSON.stringify(details));
    });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const renderPage = () =>
    render(<ItemPage input={{ kind: "promenade.gitlab.item", key: "k", data: { kind: "mr", iid: 1, title: "x" } }} />);

  it("shows the state, labels, pipeline, approvals and what it closes", async () => {
    renderPage();
    expect(await screen.findByText("Retry failed merchant webhooks")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    // The label in its GitLab colour, with dark text on it (light label).
    await waitFor(() => expect(screen.getByText("webhooks").style.background).toBe("rgb(240, 173, 78)"));
    expect(screen.getByText("webhooks").style.color).toBe("rgb(31, 31, 31)");
    const pipeline = await screen.findByRole("region", { name: "Pipeline" });
    expect(within(pipeline).getByText("failed")).toBeTruthy();
    // Each stage, then its job (named like it here).
    await waitFor(() => expect(within(pipeline).getAllByText("lint")).toHaveLength(2));
    expect(within(pipeline).getAllByText("test")).toHaveLength(2);
    expect(await screen.findByText("Webhooks are lost")).toBeTruthy();
    expect(screen.getByText("Ready to merge")).toBeTruthy();
  });

  it("approves", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approved by Ada Lovelace")).toBeTruthy();
    expect(mocks.glabApi).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ method: "POST", endpoint: "projects/acme%2Fshop/merge_requests/1/approve" }),
    );
  });

  it("shows a diff thread with its code, its replies and emojis; replies and resolves", async () => {
    renderPage();
    expect(await screen.findByText("blocks")).toBeTruthy();
    expect(screen.getByText("src/w.py:3")).toBeTruthy();
    expect(await screen.findByText("self.sleep(delay)")).toBeTruthy();
    expect(screen.getByText("Fair point")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("👍")).toBeTruthy());
    expect(screen.getByText("added 1 commit")).toBeTruthy();

    fireEvent.click(screen.getByText("Reply…"));
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), { target: { value: "Moved to a job" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() =>
      expect(mocks.glabApi).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          method: "POST",
          endpoint: "projects/acme%2Fshop/merge_requests/1/discussions/d1/notes",
          body: JSON.stringify({ body: "Moved to a job" }),
        }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Resolve Thread" }));
    await waitFor(() =>
      expect(mocks.glabApi).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          method: "PUT",
          endpoint: "projects/acme%2Fshop/merge_requests/1/discussions/d1?resolved=true",
        }),
      ),
    );

    fireEvent.click(screen.getByText("src/w.py:3"));
    expect(mocks.openFile).not.toHaveBeenCalled(); // no project root in tests
  });

  it("gives an emoji, and loads uploaded images through glab", async () => {
    renderPage();
    const [add] = await screen.findAllByRole("button", { name: "Add Reaction" });
    fireEvent.click(add!);
    fireEvent.click(screen.getByRole("menuitem", { name: "rocket" }));
    await waitFor(() =>
      expect(mocks.glabApi).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          method: "POST",
          endpoint: "projects/acme%2Fshop/merge_requests/1/award_emoji",
          body: JSON.stringify({ name: "rocket" }),
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByAltText("graph").getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo="),
    );
    expect(mocks.glabApi).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ endpoint: "projects/acme%2Fshop/uploads/abc/graph.png", binary: true }),
    );
  });

  const calls = (match: (e: string) => boolean) =>
    mocks.glabApi.mock.calls
      .map((c) => c[1] as { method: string; endpoint: string; paginate: boolean })
      .filter((r) => r.method === "GET" && match(r.endpoint));

  it("reads one page of the diff, for the files threads are on, never the whole diff", async () => {
    renderPage();
    expect(await screen.findByText("self.sleep(delay)")).toBeTruthy();
    expect(calls((e) => e.includes("/diffs"))).toEqual([
      expect.objectContaining({ endpoint: paths.diffs(project, 1), paginate: false }),
    ]);
    expect(paths.diffs(project, 1)).toBe("projects/acme%2Fshop/merge_requests/1/diffs?per_page=50");
    expect(paths.diffs(project, 1, 2)).toBe("projects/acme%2Fshop/merge_requests/1/diffs?per_page=50&page=2");
  });

  it("does not read the diff when no thread is on the code", async () => {
    const base = mocks.glabApi.getMockImplementation()!;
    mocks.glabApi.mockImplementation((repo: unknown, req: { method: string; endpoint: string }) =>
      req.endpoint.includes("/discussions") ? ok(JSON.stringify([discussions[1]])) : base(repo, req),
    );
    renderPage();
    expect(await screen.findByText("added 1 commit")).toBeTruthy();
    await waitFor(() => expect(calls((e) => e.endsWith("/approvals")).length).toBe(1));
    expect(calls((e) => e.includes("/diffs"))).toEqual([]);
  });

  it("does not load the tab again each time it shows; Refresh does", async () => {
    const item = (e: string) => e === "projects/acme%2Fshop/merge_requests/1";
    renderPage();
    expect(await screen.findByText("Retry failed merchant webhooks")).toBeTruthy();
    await waitFor(() => expect(calls((e) => e.endsWith("/approvals")).length).toBe(1));
    cleanup();
    renderPage();
    expect(await screen.findByText("Retry failed merchant webhooks")).toBeTruthy();
    expect(calls(item)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls(item)).toHaveLength(2));
  });

  it("shows suggestions as such and highlights code in the theme's colours", async () => {
    const base = mocks.glabApi.getMockImplementation()!;
    const description = "```suggestion:-0+0\nretry(delay)\n```\n\n```js\nconst a = 1;\n```";
    mocks.glabApi.mockImplementation((repo: unknown, req: { method: string; endpoint: string }) =>
      req.endpoint === "projects/acme%2Fshop/merge_requests/1"
        ? ok(JSON.stringify({ ...details, description }))
        : base(repo, req),
    );
    const { container } = renderPage();
    expect(await screen.findByText("Suggested change")).toBeTruthy();
    expect(screen.getByText("retry(delay)")).toBeTruthy();
    await waitFor(() => expect(container.querySelector("pre .tok-keyword")?.textContent).toBe("const"));
  });

  it("opens the issues it references in tabs", async () => {
    renderPage();
    fireEvent.click(await screen.findByText("#1"));
    expect(mocks.openInput).toHaveBeenCalledWith(
      expect.objectContaining({ data: { kind: "issue", iid: 1, title: "#1" } }),
      { focus: true },
    );
  });
});
