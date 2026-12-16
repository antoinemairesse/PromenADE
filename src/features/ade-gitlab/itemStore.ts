/**
 * The state of the merge requests and issues open in editor tabs: each one's details,
 * threads, award emojis, and for a merge request its pipeline, approvals and diff (for the code
 * of its diff threads). Every change (a reply, a resolved thread, an emoji, an approval) is sent
 * through glab, then the part it touched is loaded again.
 *
 * Big merge requests stay cheap: the diff is only read for the files threads are on (a few
 * pages at most), and the emojis of a comment and the file a thread is on are asked for once
 * the comment shows, a few at a time.
 */
import { useEffect } from "react";
import { create } from "zustand";
import {
  DIFF_PAGE,
  DIFF_PAGES_MAX,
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
import { currentUser, errorText, glab, glabText, useGitLab } from "./store";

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
  /** The file diffs the threads are on; null until read. */
  diffs: GLFileDiff[] | null;
  /** Issues the merge request closes, or merge requests related to the issue. */
  related: GLRef[];
  /** A change being sent (a comment, an approval…). */
  busy: boolean;
  /** Why the last change failed. */
  actionError: string | null;
  /** When it was last loaded (ms), to not load it again each time its tab shows. */
  loadedAt: number;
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
  loadedAt: 0,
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

async function loadMe() {
  if (useGitLabItems.getState().me) return;
  const user = await optional(currentUser(), null);
  if (user) useGitLabItems.setState({ me: user });
}

interface LabelsOf {
  labels: (GLLabel | string)[];
}

/** The colours of the item's labels not known yet: the item with its labels' details. */
async function loadLabels(p: GitLabProject, kind: GLKind, iid: number, names: readonly string[]) {
  const known = useGitLabItems.getState().labels;
  if (names.every((n) => known[n])) return;
  const list = await optional(glab<LabelsOf[]>("GET", paths.labelsOf(p, kind, iid)), null);
  const found = (list?.[0]?.labels ?? []).filter((l): l is GLLabel => typeof l === "object" && !!l?.name);
  if (found.length)
    useGitLabItems.setState((s) => ({ labels: { ...s.labels, ...Object.fromEntries(found.map((l) => [l.name, l])) } }));
}

/** At most this many emoji and file requests at a time (a merge request may have hundreds of comments). */
const LAZY_AT_ONCE = 4;
const lazyQueue: (() => Promise<void>)[] = [];
let lazyRunning = 0;

function lazily(task: () => Promise<void>) {
  lazyQueue.push(task);
  pump();
}

function pump() {
  while (lazyRunning < LAZY_AT_ONCE && lazyQueue.length) {
    const task = lazyQueue.shift()!;
    lazyRunning++;
    void task()
      .catch(() => {})
      .finally(() => {
        lazyRunning--;
        pump();
      });
  }
}

/** The comments whose emojis are being asked for: `kind:iid:note`. */
const askingAwards = new Set<string>();

/** The award emojis of a comment, asked for once it shows (and not again once known). */
export function loadNoteAwards(kind: GLKind, iid: number, note: number): void {
  const key = `${itemKey(kind, iid)}:${note}`;
  if (askingAwards.has(key) || useGitLabItems.getState().items[itemKey(kind, iid)]?.noteAwards[note]) return;
  askingAwards.add(key);
  lazily(async () => {
    try {
      const awards = await optional(glab<GLAward[]>("GET", paths.awards(project(), kind, iid, note)), []);
      patch(kind, iid, {
        noteAwards: { ...useGitLabItems.getState().items[itemKey(kind, iid)]?.noteAwards, [note]: awards ?? [] },
      });
    } finally {
      askingAwards.delete(key);
    }
  });
}

async function loadDiscussions(p: GitLabProject, kind: GLKind, iid: number) {
  // Every thread (paginated): hundreds of comments are a few pages, and the page shows them all.
  const discussions = (await glab<GLDiscussion[]>("GET", paths.discussions(p, kind, iid), undefined, true)) ?? [];
  patch(kind, iid, { discussions });
  return discussions;
}

/** The files the diff threads are on. */
function threadFiles(discussions: readonly GLDiscussion[]): Set<string> {
  const files = new Set<string>();
  for (const d of discussions)
    for (const n of d.notes) {
      const path = n.position?.new_path ?? n.position?.old_path;
      if (path) files.add(path);
    }
  return files;
}

/**
 * The file diffs the threads are on: pages of the merge request's diff until each of their
 * files is found, a few pages at most. Never the whole diff of a big merge request; a thread
 * on a file further on shows that file's code at its commit instead.
 */
async function loadThreadDiffs(p: GitLabProject, iid: number, discussions: readonly GLDiscussion[]) {
  const wanted = threadFiles(discussions);
  if (!wanted.size) return [];
  const found: GLFileDiff[] = [];
  for (let page = 1; page <= DIFF_PAGES_MAX && wanted.size; page++) {
    // oxlint-disable-next-line no-await-in-loop -- one page after the other, until the files are found
    const list = (await glab<GLFileDiff[]>("GET", paths.diffs(p, iid, page))) ?? [];
    for (const d of list)
      if (wanted.has(d.new_path) || wanted.has(d.old_path)) {
        found.push(d);
        wanted.delete(d.new_path);
        wanted.delete(d.old_path);
      }
    if (list.length < DIFF_PAGE) break;
  }
  return found;
}

/** How long a loaded item counts as fresh when its tab shows again (the Refresh button reloads it). */
const ITEM_FRESH_FOR = 60_000;

const loading = new Map<string, Promise<void>>();

/**
 * Loads (or reloads) a merge request or an issue with everything its page shows. Without
 * `force`, an item loaded in the last minute or being loaded is not asked for again.
 */
export function loadItem(kind: GLKind, iid: number, force = false): Promise<void> {
  const key = itemKey(kind, iid);
  const running = loading.get(key);
  if (running) return running;
  const current = useGitLabItems.getState().items[key];
  if (!force && current?.details && current.status === "ready" && Date.now() - current.loadedAt < ITEM_FRESH_FOR)
    return Promise.resolve();
  const promise = fetchItem(kind, iid, force).finally(() => loading.delete(key));
  loading.set(key, promise);
  return promise;
}

async function fetchItem(kind: GLKind, iid: number, force: boolean): Promise<void> {
  const key = itemKey(kind, iid);
  const current = useGitLabItems.getState().items[key];
  patch(kind, iid, { status: current?.details ? "ready" : "loading", error: null });
  // The emojis of the comments are asked for again as they show.
  if (force) patch(kind, iid, { noteAwards: {} });
  try {
    const p = project();
    void loadMe();
    const [details, awards, discussions] = await Promise.all([
      glab<GLItemDetails>("GET", paths.item(p, kind, iid)),
      optional(glab<GLAward[]>("GET", paths.awards(p, kind, iid, null)), []),
      loadDiscussions(p, kind, iid),
    ]);
    patch(kind, iid, { details, awards: awards ?? [], status: "ready", loadedAt: Date.now() });
    void loadLabels(p, kind, iid, details.labels ?? []);
    if (kind === "mr") {
      const pipeline = details.head_pipeline?.id;
      const [approvals, jobs, diffs, related] = await Promise.all([
        optional(glab<GLApprovals>("GET", paths.approvals(p, iid)), null),
        // The head pipeline's jobs: one page (100), not every pipeline of the merge request.
        pipeline ? optional(glab<GLJob[]>("GET", paths.jobs(p, pipeline)), []) : Promise.resolve([]),
        optional(loadThreadDiffs(p, iid, discussions), [] as GLFileDiff[]),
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
const parsed = new WeakMap<GLFileDiff, DiffLine[]>();

/** A file's diff lines, parsed once (a big file's diff has thousands, and each thread on it reads them). */
function diffLines(diff: GLFileDiff): DiffLine[] {
  let lines = parsed.get(diff);
  if (!lines) parsed.set(diff, (lines = parseDiff(diff.diff ?? "")));
  return lines;
}

/**
 * The code a diff thread is about: from the merge request's diff, else the file at that commit
 * (asked for only once the thread shows: `visible`).
 */
export function useSnippet(iid: number, position: GLPosition | null | undefined, visible = true): DiffLine[] | null {
  const diffs = useGitLabItems((s) => s.items[itemKey("mr", iid)]?.diffs ?? null);
  const path = position ? (position.new_path ?? position.old_path) : null;
  const line = position ? (position.new_line ?? position.old_line) : null;
  const fileKey = position && path ? `${path}@${position.head_sha}` : "";
  const file = useGitLabItems((s) => (fileKey ? s.files[fileKey] : undefined));
  const diff = path ? diffs?.find((d) => d.new_path === path || d.old_path === path) : undefined;
  const fromDiff = diff && position ? diffSnippet(diffLines(diff), position) : null;
  // Once the diff is loaded and does not show the line, the file at that commit is fetched.
  const needFile = visible && !fromDiff && diffs !== null && !!fileKey && !!line && file === undefined;
  useEffect(() => {
    if (needFile && path && position) loadFile(path, position.head_sha, fileKey);
  }, [needFile, path, position, fileKey]);
  if (fromDiff) return fromDiff;
  return file && line ? fileSnippet(file, line) : null;
}

function loadFile(path: string, sha: string, key: string) {
  useGitLabItems.setState((s) => ({ files: { ...s.files, [key]: null } }));
  lazily(async () => {
    try {
      const text = await glabText("GET", paths.rawFile(project(), path, sha));
      useGitLabItems.setState((s) => ({ files: { ...s.files, [key]: text } }));
    } catch {
      // Left empty: the thread shows its file and line without the code.
    }
  });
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
