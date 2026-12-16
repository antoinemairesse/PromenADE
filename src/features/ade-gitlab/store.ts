/**
 * The GitLab window's state: the project (from the Git remote), its open merge requests and
 * issues (each opens in a tab: itemStore.ts). Everything goes through `glab api` (commands.glabApi),
 * which holds the login to the instance. The lists are searched and filtered by the instance and
 * loaded a page at a time: a project at work has hundreds of open merge requests.
 */
import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { debugSpan } from "@/features/ade-debug/recorder";
import { call, commands } from "@/platform/ipc";
import {
  branchMergeRequestPath,
  gitLabProjectOf,
  itemsPath,
  PER_PAGE,
  type GitLabProject,
  type GLFilter,
  type GLIssue,
  type GLKind,
  type GLMergeRequest,
  type GLUser,
} from "./model";

export type GitLabStatus = "idle" | "loading" | "ready" | "noRemote" | "noGlab" | "error";
export type GLItem = GLMergeRequest | GLIssue;

export interface GitLabState {
  status: GitLabStatus;
  error: string | null;
  project: GitLabProject | null;
  kind: GLKind;
  /** The pages loaded so far of each list. */
  items: Record<GLKind, GLItem[]>;
  /** The last page loaded of each list. */
  page: Record<GLKind, number>;
  /** Whether the instance has more (the last page was full). */
  more: Record<GLKind, boolean>;
  /** A list being searched, filtered or extended (the window stays usable meanwhile). */
  listLoading: Record<GLKind, boolean>;
  /** Why the last search, filter or "Load more" of a list failed. */
  listError: Record<GLKind, string | null>;
  /** Searched by the instance in both lists. */
  search: string;
  filter: Record<GLKind, GLFilter>;
  /** The signed-in user (`GET /user`), once a filter or a page needed it. */
  me: GLUser | null;
}

const initial: GitLabState = {
  status: "idle",
  error: null,
  project: null,
  kind: "mr",
  items: { mr: [], issue: [] },
  page: { mr: 0, issue: 0 },
  more: { mr: false, issue: false },
  listLoading: { mr: false, issue: false },
  listError: { mr: null, issue: null },
  search: "",
  filter: { mr: "all", issue: "all" },
  me: null,
};

export const useGitLab = create<GitLabState>(() => initial);

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

/** A REST call on the project's instance through glab; the body as text (base64 if `binary`). */
export async function glabText(
  method: HttpMethod,
  endpoint: string,
  { body, paginate = false, binary = false }: { body?: unknown; paginate?: boolean; binary?: boolean } = {},
): Promise<string> {
  const host = useGitLab.getState().project?.host ?? null;
  // Debug mode times the call; the query's values (a search, a user id) stay out of the report.
  const [path, query] = endpoint.split("?");
  const end = debugSpan("gitlab", `${method} ${path}${query ? `?${query.replace(/=[^&]*/g, "")}` : ""}`);
  try {
    const text = await call(
      commands.glabApi(null, {
        method,
        endpoint,
        body: body === undefined ? null : JSON.stringify(body),
        paginate,
        host,
        binary,
      }),
    );
    end(`${text.length} chars`);
    return text;
  } catch (e) {
    end(`failed: ${errorText(e)}`);
    throw e;
  }
}

/** A REST call on the project's instance; the parsed JSON body. */
export async function glab<T>(method: HttpMethod, endpoint: string, body?: unknown, paginate = false): Promise<T> {
  const text = await glabText(method, endpoint, { body, paginate });
  return (text.trim() ? JSON.parse(text) : null) as T;
}

let userRequest: { host: string; promise: Promise<GLUser> } | null = null;

/** The signed-in user of the project's instance, asked once (`GET /user`). */
export function currentUser(): Promise<GLUser> {
  const { me, project } = useGitLab.getState();
  const host = project?.host ?? "";
  if (me && userRequest?.host === host) return Promise.resolve(me);
  if (userRequest?.host !== host) {
    const promise = glab<GLUser>("GET", "user").then((user) => {
      if (userRequest?.promise === promise) useGitLab.setState({ me: user });
      return user;
    });
    // A failure (signed out) is asked again next time.
    promise.catch(() => {
      if (userRequest?.promise === promise) userRequest = null;
    });
    userRequest = { host, promise };
  }
  return userRequest!.promise;
}

/** The latest request of each list: an older answer (a search typed further) is dropped. */
const listRequest: Record<GLKind, number> = { mr: 0, issue: 0 };

async function fetchPage(project: GitLabProject, kind: GLKind, page: number): Promise<GLItem[]> {
  const { search, filter } = useGitLab.getState();
  const f = filter[kind];
  const userId = f === "all" ? null : ((await currentUser()).id ?? null);
  if (f !== "all" && userId == null) throw new Error(tx("GitLab did not say who is signed in"));
  return (await glab<GLItem[]>("GET", itemsPath(project, kind, { search, filter: f, userId, page }))) ?? [];
}

function setList(kind: GLKind, items: GLItem[], page: number, got: number) {
  useGitLab.setState((s) => ({
    items: { ...s.items, [kind]: items },
    page: { ...s.page, [kind]: page },
    more: { ...s.more, [kind]: got >= PER_PAGE },
    listError: { ...s.listError, [kind]: null },
  }));
}

const setListLoading = (kind: GLKind, loading: boolean) =>
  useGitLab.setState((s) => ({ listLoading: { ...s.listLoading, [kind]: loading } }));

/** Loads the first page of a list again (after a search or a filter), or the next one. */
export async function loadList(kind: GLKind, { more = false } = {}): Promise<void> {
  const { project, status, page, listLoading } = useGitLab.getState();
  if (!project || status !== "ready") return;
  if (more && listLoading[kind]) return;
  const id = ++listRequest[kind];
  const next = more ? page[kind] + 1 : 1;
  setListLoading(kind, true);
  try {
    const got = await fetchPage(project, kind, next);
    if (id !== listRequest[kind]) return;
    const before = more ? useGitLab.getState().items[kind] : [];
    // Paging by update time: an item updated meanwhile may come again on the next page.
    const seen = new Set(before.map((i) => i.iid));
    setList(kind, [...before, ...got.filter((i) => !seen.has(i.iid))], next, got.length);
  } catch (e) {
    if (id === listRequest[kind]) useGitLab.setState((s) => ({ listError: { ...s.listError, [kind]: errorText(e) } }));
  } finally {
    if (id === listRequest[kind]) setListLoading(kind, false);
  }
}

export const loadMore = (kind: GLKind = useGitLab.getState().kind) => loadList(kind, { more: true });

const sameProject = (a: GitLabProject | null, b: GitLabProject) =>
  !!a && a.host === b.host && a.path === b.path && a.remote === b.remote;

let lastRefresh = 0;

/** Finds the project, then loads the first page of its open merge requests and issues. */
export async function refreshGitLab(): Promise<void> {
  lastRefresh = Date.now();
  listRequest.mr++;
  listRequest.issue++;
  useGitLab.setState({ status: "loading", error: null });
  try {
    const found = gitLabProjectOf(await call(commands.vcsRemotes(null)));
    if (!found) return useGitLab.setState({ status: "noRemote", project: null });
    const before = useGitLab.getState().project;
    // The same object while the remote is the same: the open tabs don't load again.
    const project = sameProject(before, found) ? before! : found;
    if (project !== before) {
      userRequest = null;
      useGitLab.setState({ project, me: null });
    }
    if (!(await call(commands.glabAvailable()))) return useGitLab.setState({ status: "noGlab" });
    const ids = { mr: listRequest.mr, issue: listRequest.issue };
    const [mr, issue] = await Promise.all([fetchPage(project, "mr", 1), fetchPage(project, "issue", 1)]);
    if (ids.mr !== listRequest.mr || ids.issue !== listRequest.issue) return;
    useGitLab.setState({ status: "ready", listLoading: { mr: false, issue: false } });
    setList("mr", mr, 1, mr.length);
    setList("issue", issue, 1, issue.length);
  } catch (e) {
    useGitLab.setState({ status: "error", error: errorText(e) });
  }
}

/** What is worth checking again without the user asking: the remote or glab may be there now. */
const STALE = new Set<GitLabStatus>(["idle", "noRemote", "noGlab"]);

/** How often the window shows or the IDE's focus may look for the remote again. */
export const AUTO_REFRESH_EVERY = 60_000;

/**
 * Looks for the remote and glab again when the window shows or the IDE gets the focus back,
 * at most once a minute, never while a load runs, and not once the lists are there (the user
 * refreshes them).
 */
export function refreshIfStale(now = Date.now()): void {
  const { status } = useGitLab.getState();
  if (!STALE.has(status)) return;
  if (status !== "idle" && now - lastRefresh < AUTO_REFRESH_EVERY) return;
  void refreshGitLab();
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;

/** How long the search waits for the typing to pause before asking the instance. */
const SEARCH_DELAY = 350;

/** Searches both lists, once the typing pauses (`delay` 0: now, as Enter does). */
export function setSearch(search: string, delay = SEARCH_DELAY): void {
  // The same text again only matters to run a pending search now.
  if (search === useGitLab.getState().search && (delay > 0 || searchTimer === undefined)) return;
  useGitLab.setState({ search });
  clearTimeout(searchTimer);
  const run = () => {
    searchTimer = undefined;
    void Promise.all([loadList("mr"), loadList("issue")]);
  };
  if (delay > 0) searchTimer = setTimeout(run, delay);
  else run();
}

export function setFilter(kind: GLKind, filter: GLFilter): void {
  if (useGitLab.getState().filter[kind] === filter) return;
  useGitLab.setState((s) => ({ filter: { ...s.filter, [kind]: filter } }));
  void loadList(kind);
}

export const showKind = (kind: GLKind) => useGitLab.setState({ kind });

export const resetGitLab = () => {
  clearTimeout(searchTimer);
  listRequest.mr++;
  listRequest.issue++;
  userRequest = null;
  lastRefresh = 0;
  useGitLab.setState(initial);
};

/**
 * The open merge request whose source branch is `branch`, or null (no glab, no GitLab remote,
 * no merge request, any failure). Finds the project from the remotes when the GitLab window
 * has not yet.
 */
export async function mergeRequestOfBranch(
  branch: string,
): Promise<{ iid: number; targetBranch: string; webUrl: string } | null> {
  try {
    if (!branch) return null;
    let project = useGitLab.getState().project;
    if (!project) {
      project = gitLabProjectOf(await call(commands.vcsRemotes(null)));
      if (!project) return null;
      if (!(await call(commands.glabAvailable()))) return null;
    }
    const text = await call(
      commands.glabApi(null, {
        method: "GET",
        endpoint: branchMergeRequestPath(project, branch),
        body: null,
        paginate: false,
        host: project.host,
        binary: false,
      }),
    );
    const list = (text.trim() ? JSON.parse(text) : []) as GLMergeRequest[];
    const mr = Array.isArray(list) ? list.find((m) => m.source_branch === branch) : undefined;
    return mr ? { iid: mr.iid, targetBranch: mr.target_branch, webUrl: mr.web_url } : null;
  } catch {
    return null;
  }
}
