/**
 * The GitLab window's state: the project (from the Git remote), its open merge requests and
 * issues, the one opened and its comments. Everything goes through `glab api` (commands.glabApi),
 * which holds the login to the instance.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import {
  gitLabProjectOf,
  newNotePath,
  notesPath,
  openItemsPath,
  type GitLabProject,
  type GLIssue,
  type GLKind,
  type GLMergeRequest,
  type GLNote,
} from "./model";

export type GitLabStatus = "idle" | "loading" | "ready" | "noRemote" | "noGlab" | "error";
export type GLItem = GLMergeRequest | GLIssue;

export interface GitLabState {
  status: GitLabStatus;
  error: string | null;
  project: GitLabProject | null;
  kind: GLKind;
  items: Record<GLKind, GLItem[]>;
  /** The merge request or issue shown, with its comments once loaded. */
  open: { kind: GLKind; iid: number } | null;
  notes: GLNote[] | null;
  notesError: string | null;
  posting: boolean;
}

const initial: GitLabState = {
  status: "idle",
  error: null,
  project: null,
  kind: "mr",
  items: { mr: [], issue: [] },
  open: null,
  notes: null,
  notesError: null,
  posting: false,
};

export const useGitLab = create<GitLabState>(() => initial);

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A REST call on the project's instance; the parsed JSON body. */
async function glab<T>(method: "GET" | "POST", endpoint: string, body?: unknown, paginate = false): Promise<T> {
  const host = useGitLab.getState().project?.host ?? null;
  const text = await call(
    commands.glabApi(null, {
      method,
      endpoint,
      body: body === undefined ? null : JSON.stringify(body),
      paginate,
      host,
    }),
  );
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

/** Shows a merge request or an issue, and loads its comments. */
export async function openItem(kind: GLKind, iid: number): Promise<void> {
  const project = useGitLab.getState().project;
  if (!project) return;
  useGitLab.setState({ open: { kind, iid }, notes: null, notesError: null });
  try {
    const notes = await glab<GLNote[]>("GET", notesPath(project, kind, iid), undefined, true);
    if (sameOpen(kind, iid)) useGitLab.setState({ notes: notes ?? [] });
  } catch (e) {
    if (sameOpen(kind, iid)) useGitLab.setState({ notesError: errorText(e), notes: [] });
  }
}

const sameOpen = (kind: GLKind, iid: number) => {
  const open = useGitLab.getState().open;
  return open?.kind === kind && open.iid === iid;
};

export const closeItem = () => useGitLab.setState({ open: null, notes: null, notesError: null });

/** Posts a comment on the open merge request or issue; true once posted. */
export async function postComment(text: string): Promise<boolean> {
  const { project, open } = useGitLab.getState();
  const body = text.trim();
  if (!project || !open || !body) return false;
  useGitLab.setState({ posting: true, notesError: null });
  try {
    const note = await glab<GLNote>("POST", newNotePath(project, open.kind, open.iid), { body });
    if (sameOpen(open.kind, open.iid) && note) useGitLab.setState((s) => ({ notes: [...(s.notes ?? []), note] }));
    return true;
  } catch (e) {
    useGitLab.setState({ notesError: errorText(e) });
    return false;
  } finally {
    useGitLab.setState({ posting: false });
  }
}

/** The merge request or issue shown. */
export function openedItem(s: GitLabState): GLItem | null {
  if (!s.open) return null;
  return s.items[s.open.kind].find((i) => i.iid === s.open!.iid) ?? null;
}

export const resetGitLab = () => useGitLab.setState(initial);
