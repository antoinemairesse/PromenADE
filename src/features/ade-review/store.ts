/**
 * Simple review, the state: the target branch, the base (merge base of HEAD and the target)
 * and the files that changed since. Loaded when a review starts and reloaded when the
 * repository changes while it runs.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { refreshViewed } from "./viewed";
import { joinPath, reviewFiles, samePath, TARGET_CANDIDATES, type ReviewFile } from "./model";

export interface ReviewState {
  /** A review is running: its files are marked in the editors. */
  active: boolean;
  status: "idle" | "loading" | "ready" | "error";
  root: string | null;
  target: string | null;
  /** Merge base of HEAD and the target. */
  base: string | null;
  files: ReviewFile[];
  error: string | null;
}

const INITIAL: ReviewState = {
  active: false,
  status: "idle",
  root: null,
  target: null,
  base: null,
  files: [],
  error: null,
};

export const useReview = create<ReviewState>(() => INITIAL);

const targetKey = (root: string) => `promenade.review.target:${root}`;

/** The target branch chosen for the project, if any. */
export function savedTarget(root: string): string | null {
  try {
    return localStorage.getItem(targetKey(root));
  } catch {
    return null;
  }
}

/** Chooses the project's target branch and reloads the review. */
export async function setTarget(target: string): Promise<void> {
  const root = useReview.getState().root ?? projectRoot();
  if (root) {
    try {
      localStorage.setItem(targetKey(root), target);
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
  }
  useReview.setState({ target });
  await loadReview();
}

function projectRoot(): string | null {
  return useProject.getState().project?.root ?? null;
}

async function mergeBase(target: string): Promise<string | null> {
  try {
    return await call(commands.vcsMergeBase(null, "HEAD", target));
  } catch {
    return null;
  }
}

/** The target and its merge base with HEAD: the chosen target, else the first candidate that exists. */
async function resolveBase(root: string): Promise<{ target: string; base: string } | null> {
  const chosen = useReview.getState().target ?? savedTarget(root);
  const targets = chosen ? [chosen] : TARGET_CANDIDATES;
  const bases = await Promise.all(targets.map(mergeBase));
  const i = bases.findIndex((base) => base !== null);
  return i < 0 ? null : { target: targets[i]!, base: bases[i]! };
}

let loading: Promise<void> | null = null;
let again = false;

/** Loads (or reloads) the review; calls made while it loads run once more afterwards. */
export function loadReview(): Promise<void> {
  if (loading) {
    again = true;
    return loading;
  }
  const run = async (): Promise<void> => {
    again = false;
    await loadOnce();
    if (again) return run();
  };
  loading = run().finally(() => (loading = null));
  return loading;
}

async function loadOnce(): Promise<void> {
  const root = projectRoot();
  if (!root) {
    useReview.setState({ ...INITIAL, active: useReview.getState().active });
    return;
  }
  if (useReview.getState().root !== root) useReview.setState({ root, target: null, files: [], base: null });
  useReview.setState({ status: "loading", error: null });
  try {
    const resolved = await resolveBase(root);
    if (!resolved) {
      useReview.setState({ status: "error", base: null, files: [], error: "noTarget" });
      return;
    }
    const [changed, status] = await Promise.all([
      call(commands.vcsDiffWithWorktree(null, resolved.base)),
      call(commands.vcsStatus()).catch(() => []),
    ]);
    baseTexts.clear();
    const files = reviewFiles(root, changed, status);
    await refreshViewed(root, files);
    useReview.setState({ status: "ready", target: resolved.target, base: resolved.base, files, error: null });
  } catch (e) {
    useReview.setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
  }
}

/** Starts the review (or keeps it running) and loads it. */
export function startReview(): Promise<void> {
  useReview.setState({ active: true });
  return loadReview();
}

export function stopReview(): void {
  useReview.setState({ active: false });
}

/** The review file at `path`, while a review is running. */
export function reviewFileAt(path: string, s: ReviewState = useReview.getState()): ReviewFile | null {
  if (!s.active || s.status !== "ready") return null;
  return s.files.find((f) => samePath(f.path, path)) ?? null;
}

const baseTexts = new Map<string, Promise<string>>();

/** The text of `file` at the review base: empty for a file that did not exist there. */
export function baseText(file: ReviewFile, s: ReviewState = useReview.getState()): Promise<string> {
  const { base, root } = s;
  if (!base || !root || file.kind === "added" || file.kind === "untracked") return Promise.resolve("");
  const atBase = joinPath(root, file.oldRel ?? file.rel);
  const key = `${base}\0${atBase}`;
  let text = baseTexts.get(key);
  if (!text) {
    text = call(commands.vcsFileAt(atBase, base)).then(
      (t) => t ?? "",
      () => "",
    );
    baseTexts.set(key, text);
  }
  return text;
}

/** For tests. */
export function resetReview(): void {
  baseTexts.clear();
  useReview.setState(INITIAL);
}
