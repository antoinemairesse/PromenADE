/**
 * The state of the merge requests and issues open in editor tabs: each one's details,
 * threads, award emojis, and for a merge request its pipeline, approvals and diff (for the code
 * of its diff threads). Every change (a reply, a resolved thread, an emoji, an approval) is sent
 * through glab, then the part it touched is loaded again.
 */
import { useEffect } from "react";
import { create } from "zustand";
import {
  diffSnippet,
  fileSnippet,
  parseDiff,
  paths,
  type DiffLine,
  type GLApprovals,
  type GLAward,
  type GLDiscussion,
  type GLFileDiff,
  type GLItemDetails,
  type GLJob,
  type GLLabel,
  type GLPosition,
} from "./item";
import type { GitLabProject, GLKind, GLUser } from "./model";
import { errorText, glab, glabText, useGitLab } from "./store";

/** A merge request or issue another one links to (the issues a merge request closes…). */
export interface GLRef {
  iid: number;
  title: string;
  state: string;
  web_url: string;
}

export interface ItemState {
  status: "loading" | "ready" | "error";
  error: string | null;
  details: GLItemDetails | null;
  discussions: GLDiscussion[];
  awards: GLAward[];
  noteAwards: Record<number, GLAward[]>;
  approvals: GLApprovals | null;
  jobs: GLJob[];
  diffs: GLFileDiff[] | null;
  /** Issues the merge request closes, or merge requests related to the issue. */
  related: GLRef[];
  /** A change being sent (a comment, an approval…). */
  busy: boolean;
  /** Why the last change failed. */
  actionError: string | null;
}

interface ItemsState {
  items: Record<string, ItemState>;
  me: GLUser | null;
  labels: Record<string, GLLabel>;
  /** Files at a commit (`path@sha`), for threads on code the diff no longer shows. */
  files: Record<string, string | null>;
  /** Uploaded images as data URLs, by their `/uploads/…` path. */
  uploads: Record<string, string | null>;
}

export const useGitLabItems = create<ItemsState>(() => ({ items: {}, me: null, labels: {}, files: {}, uploads: {} }));

export const itemKey = (kind: GLKind, iid: number) => `${kind}:${iid}`;

const EMPTY: ItemState = {
  status: "loading",
  error: null,
  details: null,
  discussions: [],
  awards: [],
  noteAwards: {},
  approvals: null,
  jobs: [],
  diffs: null,
  related: [],
  busy: false,
  actionError: null,
};

function patch(kind: GLKind, iid: number, change: Partial<ItemState>) {
  const key = itemKey(kind, iid);
  useGitLabItems.setState((s) => ({ items: { ...s.items, [key]: { ...(s.items[key] ?? EMPTY), ...change } } }));
}

const project = (): GitLabProject => {
  const p = useGitLab.getState().project;
  if (!p) throw new Error("No GitLab project");
  return p;
};

/** Loads what nothing else needs right away, without failing the page. */
const optional = <T>(promise: Promise<T>, fallback: T) => promise.catch(() => fallback);

async function loadShared(p: GitLabProject) {
  const { me, labels } = useGitLabItems.getState();
  const [user, list] = await Promise.all([
    me ? Promise.resolve(me) : optional(glab<GLUser>("GET", "user"), null),
    Object.keys(labels).length ? Promise.resolve(null) : optional(glab<GLLabel[]>("GET", paths.labels(p)), null),
  ]);
  useGitLabItems.setState((s) => ({
    me: user ?? s.me,
    labels: list ? Object.fromEntries(list.map((l) => [l.name, l])) : s.labels,
  }));
}

async function loadNoteAwards(p: GitLabProject, kind: GLKind, iid: number, discussions: readonly GLDiscussion[]) {
  const notes = discussions.flatMap((d) => d.notes).filter((n) => !n.system);
  const awards = await Promise.all(
    notes.map((n) => optional(glab<GLAward[]>("GET", paths.awards(p, kind, iid, n.id)), [] as GLAward[])),
  );
  patch(kind, iid, { noteAwards: Object.fromEntries(notes.map((n, i) => [n.id, awards[i] ?? []])) });
}

async function loadDiscussions(p: GitLabProject, kind: GLKind, iid: number) {
  const discussions = (await glab<GLDiscussion[]>("GET", paths.discussions(p, kind, iid), undefined, true)) ?? [];
  patch(kind, iid, { discussions });
  void loadNoteAwards(p, kind, iid, discussions);
}

/** Loads (or reloads) a merge request or an issue with everything its page shows. */
export async function loadItem(kind: GLKind, iid: number): Promise<void> {
  const current = useGitLabItems.getState().items[itemKey(kind, iid)];
  patch(kind, iid, { status: current?.details ? "ready" : "loading", error: null });
  try {
    const p = project();
    void loadShared(p);
    const [details, awards] = await Promise.all([
      glab<GLItemDetails>("GET", paths.item(p, kind, iid)),
      optional(glab<GLAward[]>("GET", paths.awards(p, kind, iid, null)), []),
      loadDiscussions(p, kind, iid),
    ]);
    patch(kind, iid, { details, awards: awards ?? [], status: "ready" });
    if (kind === "mr") {
      const pipeline = details.head_pipeline?.id;
      const [approvals, jobs, diffs, related] = await Promise.all([
        optional(glab<GLApprovals>("GET", paths.approvals(p, iid)), null),
        pipeline ? optional(glab<GLJob[]>("GET", paths.jobs(p, pipeline)), []) : Promise.resolve([]),
        optional(glab<GLFileDiff[]>("GET", paths.diffs(p, iid), undefined, true), null),
        optional(glab<GLRef[]>("GET", paths.closingIssues(p, iid)), []),
      ]);
      patch(kind, iid, { approvals, jobs: jobs ?? [], diffs, related: related ?? [] });
    } else {
      const related = await optional(glab<GLRef[]>("GET", paths.relatedMrs(p, iid)), []);
      patch(kind, iid, { related: related ?? [] });
    }
  } catch (e) {
    patch(kind, iid, { status: "error", error: errorText(e) });
  }
}

/** Sends a change, then reloads what it touched; false when it failed (the error is shown). */
async function change(
  kind: GLKind,
  iid: number,
  send: (p: GitLabProject) => Promise<unknown>,
  reload: (p: GitLabProject) => Promise<unknown>,
) {
  patch(kind, iid, { busy: true, actionError: null });
  try {
    const p = project();
    await send(p);
    await reload(p);
    return true;
  } catch (e) {
    patch(kind, iid, { actionError: errorText(e) });
    return false;
  } finally {
    patch(kind, iid, { busy: false });
  }
}

/** A new thread on the merge request or issue. */
export const addComment = (kind: GLKind, iid: number, text: string) =>
  text.trim()
    ? change(
        kind,
        iid,
        (p) => glab("POST", paths.newDiscussion(p, kind, iid), { body: text.trim() }),
        (p) => loadDiscussions(p, kind, iid),
      )
    : Promise.resolve(false);

export const reply = (kind: GLKind, iid: number, discussion: string, text: string) =>
  text.trim()
    ? change(
        kind,
        iid,
        (p) => glab("POST", paths.reply(p, kind, iid, discussion), { body: text.trim() }),
        (p) => loadDiscussions(p, kind, iid),
      )
    : Promise.resolve(false);

export const setResolved = (iid: number, discussion: string, resolved: boolean) =>
  change(
    "mr",
    iid,
    (p) => glab("PUT", paths.resolve(p, iid, discussion, resolved)),
    (p) => loadDiscussions(p, "mr", iid),
  );

/** Gives the emoji, or takes it back when the user already gave it. */
export function toggleAward(kind: GLKind, iid: number, note: number | null, name: string) {
  const state = useGitLabItems.getState();
  const me = state.me?.username;
  const item = state.items[itemKey(kind, iid)];
  const awards = (note === null ? item?.awards : item?.noteAwards[note]) ?? [];
  const mine = awards.find((a) => a.name === name && a.user.username === me);
  return change(
    kind,
    iid,
    (p) =>
      mine
        ? glab("DELETE", `${paths.awards(p, kind, iid, note)}/${mine.id}`)
        : glab("POST", paths.awards(p, kind, iid, note), { name }),
    async (p) => {
      const list = (await glab<GLAward[]>("GET", paths.awards(p, kind, iid, note))) ?? [];
      if (note === null) patch(kind, iid, { awards: list });
      else
        patch(kind, iid, {
          noteAwards: { ...useGitLabItems.getState().items[itemKey(kind, iid)]?.noteAwards, [note]: list },
        });
    },
  );
}

export const setApproved = (iid: number, approve: boolean) =>
  change(
    "mr",
    iid,
    (p) => glab("POST", paths.approve(p, iid, approve)),
    async (p) => patch("mr", iid, { approvals: await glab<GLApprovals>("GET", paths.approvals(p, iid)) }),
  );

/** Closes or reopens the merge request or issue. */
export const setOpen = (kind: GLKind, iid: number, open: boolean) =>
  change(
    kind,
    iid,
    (p) => glab("PUT", paths.item(p, kind, iid), { state_event: open ? "reopen" : "close" }),
    async (p) => {
      patch(kind, iid, { details: await glab<GLItemDetails>("GET", paths.item(p, kind, iid)) });
      await loadDiscussions(p, kind, iid);
    },
  );

/** The code a diff thread is about: from the merge request's diff, else the file at that commit. */
export function useSnippet(iid: number, position: GLPosition | null | undefined): DiffLine[] | null {
  const diffs = useGitLabItems((s) => s.items[itemKey("mr", iid)]?.diffs ?? null);
  const path = position ? (position.new_path ?? position.old_path) : null;
  const line = position ? (position.new_line ?? position.old_line) : null;
  const fileKey = position && path ? `${path}@${position.head_sha}` : "";
  const file = useGitLabItems((s) => (fileKey ? s.files[fileKey] : undefined));
  const diff = path ? diffs?.find((d) => d.new_path === path || d.old_path === path) : undefined;
  const fromDiff = diff && position ? diffSnippet(parseDiff(diff.diff), position) : null;
  // Once the diff is loaded and does not show the line, the file at that commit is fetched.
  const needFile = !fromDiff && diffs !== null && !!fileKey && !!line && file === undefined;
  useEffect(() => {
    if (needFile && path && position) void loadFile(path, position.head_sha, fileKey);
  }, [needFile, path, position, fileKey]);
  if (fromDiff) return fromDiff;
  return file && line ? fileSnippet(file, line) : null;
}

async function loadFile(path: string, sha: string, key: string) {
  useGitLabItems.setState((s) => ({ files: { ...s.files, [key]: null } }));
  try {
    const text = await glabText("GET", paths.rawFile(project(), path, sha));
    useGitLabItems.setState((s) => ({ files: { ...s.files, [key]: text } }));
  } catch {
    // Left empty: the thread shows its file and line without the code.
  }
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
};

const loadingUploads = new Map<string, Promise<string | null>>();

/** An image uploaded to a comment, as a data URL (private projects need glab's login for it). */
export function loadUpload(upload: string): Promise<string | null> {
  const cached = useGitLabItems.getState().uploads[upload];
  if (cached) return Promise.resolve(cached);
  let loading = loadingUploads.get(upload);
  if (!loading) {
    loading = fetchUpload(upload).finally(() => loadingUploads.delete(upload));
    loadingUploads.set(upload, loading);
  }
  return loading;
}

async function fetchUpload(upload: string): Promise<string | null> {
  const endpoint = paths.upload(project(), upload);
  if (!endpoint) return null;
  try {
    const base64 = (await glabText("GET", endpoint, { binary: true })).trim();
    const ext = upload.split(".").pop()?.toLowerCase() ?? "";
    const url = `data:${MIME[ext] ?? "application/octet-stream"};base64,${base64}`;
    useGitLabItems.setState((s) => ({ uploads: { ...s.uploads, [upload]: url } }));
    return url;
  } catch {
    return null;
  }
}
