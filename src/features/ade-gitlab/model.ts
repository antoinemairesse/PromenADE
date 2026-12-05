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

/** The open merge requests or issues, most recently updated first. */
export const openItemsPath = (p: GitLabProject, kind: GLKind) =>
  `${projectPath(p)}/${listPath(kind)}?state=opened&order_by=updated_at&sort=desc&per_page=50`;

/** `!12` for a merge request, `#12` for an issue. */
export const reference = (kind: GLKind, iid: number) => `${kind === "mr" ? "!" : "#"}${iid}`;
