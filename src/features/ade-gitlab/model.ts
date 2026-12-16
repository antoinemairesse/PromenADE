/**
 * GitLab: the project's repository on its instance (from the Git remote), and the REST API's
 * shapes and paths for its merge requests, issues and their comments.
 */

/** A repository on a GitLab instance: `gitlab.example.com` and `group/sub/project`. */
export interface GitLabProject {
  host: string;
  path: string;
  /** The Git remote it comes from. */
  remote: string;
}

export interface GLUser {
  /** Set by the REST API; the list filters need it (`author_id`, `reviewer_id`…). */
  id?: number;
  name: string;
  username: string;
  avatar_url?: string | null;
}

export interface GLMergeRequest {
  iid: number;
  title: string;
  description: string | null;
  state: string;
  draft?: boolean;
  author: GLUser;
  source_branch: string;
  target_branch: string;
  web_url: string;
  updated_at: string;
  user_notes_count: number;
}

export interface GLIssue {
  iid: number;
  title: string;
  description: string | null;
  state: string;
  author: GLUser;
  labels: string[];
  web_url: string;
  updated_at: string;
  user_notes_count: number;
}

export type GLKind = "mr" | "issue";

/** Hosts that are not GitLab instances, whatever the path looks like. */
const NOT_GITLAB = /^(github\.com|bitbucket\.org|dev\.azure\.com|ssh\.dev\.azure\.com|codeberg\.org)$/i;

/**
 * The GitLab project of a remote URL: `https://host[:port]/group/project(.git)`,
 * `ssh://git@host[:port]/group/project(.git)` or `git@host:group/project(.git)`. The host keeps
 * an HTTP(S) port, not an SSH one (glab talks to the web host).
 */
export function parseGitLabRemote(url: string): Omit<GitLabProject, "remote"> | null {
  const u = url.trim();
  let host: string;
  let path: string;
  let m = /^https?:\/\/(?:[^@/]+@)?([^/:]+(?::\d+)?)\/(.+?)(?:\.git)?\/?$/i.exec(u);
  if (m) {
    host = m[1]!;
    path = m[2]!;
  } else if ((m = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(u))) {
    host = m[1]!;
    path = m[2]!;
  } else if ((m = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+?)(?:\.git)?\/?$/.exec(u))) {
    host = m[1]!;
    path = m[2]!;
  } else return null;
  host = host.toLowerCase();
  if (NOT_GITLAB.test(host.replace(/:\d+$/, ""))) return null;
  // A project lives in a namespace: at least `group/project`.
  if (!/^[^/]+(\/[^/]+)+$/.test(path)) return null;
  return { host, path };
}

/** The GitLab project of the first remote that has one, `origin` first. */
export function gitLabProjectOf(
  remotes: ReadonlyArray<{ name: string; url: string; resolvedUrl?: string | null }>,
): GitLabProject | null {
  const ordered = [...remotes].sort((a, b) => Number(b.name === "origin") - Number(a.name === "origin"));
  for (const r of ordered) {
    const p = parseGitLabRemote(r.resolvedUrl ?? r.url);
    if (p) return { ...p, remote: r.name };
  }
  return null;
}

/** `projects/group%2Fproject`: the project in API paths. */
export const projectPath = (p: Pick<GitLabProject, "path">) => `projects/${encodeURIComponent(p.path)}`;

const listPath = (kind: GLKind) => (kind === "mr" ? "merge_requests" : "issues");

/** One page of the list: hundreds of open items are loaded a page at a time. */
export const PER_PAGE = 50;

/** Whose merge requests or issues the list shows: everyone's, or the signed-in user's. */
export type GLFilter = "all" | "author" | "assignee" | "reviewer";

/** The filters each list offers (issues have no reviewers). */
export const FILTERS: Record<GLKind, readonly GLFilter[]> = {
  mr: ["all", "author", "assignee", "reviewer"],
  issue: ["all", "author", "assignee"],
};

const FILTER_PARAM: Record<Exclude<GLFilter, "all">, string> = {
  author: "author_id",
  assignee: "assignee_id",
  reviewer: "reviewer_id",
};

export interface ListQuery {
  /** Searched by the instance in titles and descriptions. */
  search?: string;
  filter?: GLFilter;
  /** The signed-in user's id, for the filters other than `all`. */
  userId?: number | null;
  /** 1-based. */
  page?: number;
}

/**
 * A page of the open merge requests or issues, most recently updated first: searched and
 * filtered by the instance, so only what is shown is fetched.
 */
export function itemsPath(p: GitLabProject, kind: GLKind, query: ListQuery = {}): string {
  const { search = "", filter = "all", userId = null, page = 1 } = query;
  let path = `${projectPath(p)}/${listPath(kind)}?state=opened&order_by=updated_at&sort=desc&per_page=${PER_PAGE}`;
  if (page > 1) path += `&page=${page}`;
  if (search.trim()) path += `&search=${encodeURIComponent(search.trim())}`;
  if (filter !== "all" && FILTERS[kind].includes(filter) && userId != null)
    path += `&${FILTER_PARAM[filter]}=${userId}`;
  return path;
}

/** The first page of the open merge requests or issues. */
export const openItemsPath = (p: GitLabProject, kind: GLKind) => itemsPath(p, kind);

/** The open merge request of a source branch (at most one is open per branch). */
export const branchMergeRequestPath = (p: GitLabProject, branch: string) =>
  `${projectPath(p)}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&per_page=1`;

/** `!12` for a merge request, `#12` for an issue. */
export const reference = (kind: GLKind, iid: number) => `${kind === "mr" ? "!" : "#"}${iid}`;
