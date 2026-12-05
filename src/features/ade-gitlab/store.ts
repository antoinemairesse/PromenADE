/**
 * The GitLab window's state: the project (from the Git remote), its open merge requests and
 * issues (each opens in a tab: itemStore.ts). Everything goes through `glab api` (commands.glabApi),
 * which holds the login to the instance.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import {
  gitLabProjectOf,
  openItemsPath,
  type GitLabProject,
  type GLIssue,
  type GLKind,
  type GLMergeRequest,
} from "./model";

export type GitLabStatus = "idle" | "loading" | "ready" | "noRemote" | "noGlab" | "error";
export type GLItem = GLMergeRequest | GLIssue;

export interface GitLabState {
  status: GitLabStatus;
  error: string | null;
  project: GitLabProject | null;
  kind: GLKind;
  items: Record<GLKind, GLItem[]>;
}

const initial: GitLabState = {
  status: "idle",
  error: null,
  project: null,
  kind: "mr",
  items: { mr: [], issue: [] },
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
  return call(
    commands.glabApi(null, {
      method,
      endpoint,
      body: body === undefined ? null : JSON.stringify(body),
      paginate,
      host,
      binary,
    }),
  );
}

/** A REST call on the project's instance; the parsed JSON body. */
export async function glab<T>(method: HttpMethod, endpoint: string, body?: unknown, paginate = false): Promise<T> {
  const text = await glabText(method, endpoint, { body, paginate });
  return (text.trim() ? JSON.parse(text) : null) as T;
}

/** Finds the project, then loads its open merge requests and issues. */
export async function refreshGitLab(): Promise<void> {
  useGitLab.setState({ status: "loading", error: null });
  try {
    const project = gitLabProjectOf(await call(commands.vcsRemotes(null)));
    if (!project) return useGitLab.setState({ status: "noRemote", project: null });
    useGitLab.setState({ project });
    if (!(await call(commands.glabAvailable()))) return useGitLab.setState({ status: "noGlab" });
    const [mr, issue] = await Promise.all([
      glab<GLMergeRequest[]>("GET", openItemsPath(project, "mr")),
      glab<GLIssue[]>("GET", openItemsPath(project, "issue")),
    ]);
    useGitLab.setState({ status: "ready", items: { mr: mr ?? [], issue: issue ?? [] } });
  } catch (e) {
    useGitLab.setState({ status: "error", error: errorText(e) });
  }
}

export const showKind = (kind: GLKind) => useGitLab.setState({ kind });

export const resetGitLab = () => useGitLab.setState(initial);
