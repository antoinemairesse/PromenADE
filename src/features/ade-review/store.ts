/**
 * Simple review, the state: the target branch, the base (merge base of HEAD and the target)
 * and the files that changed since. Loaded when a review starts and reloaded when the
 * repository changes while it runs.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { debugEvent, debugSpan } from "@/features/ade-debug/recorder";
import { refreshViewed } from "./viewed";
import { isSkipped, skippedPatterns } from "./skipped";
import { joinPath, reviewFiles, samePath, TARGET_CANDIDATES, type ReviewFile } from "./model";

export interface ReviewState {
  /** A review is running: its files are marked in the editors. */
  active: boolean;
  status: "idle" | "loading" | "ready" | "error";
  root: string | null;
  target: string | null;
  /** A reload runs while the loaded review stays shown. */
  reloading: boolean;
  /** Loads done: each one may have found other line counts, even with the same files. */
  loads: number;
  /** The target found while the review loads, before its changes are listed. */
  resolving: string | null;
  /** Merge base of HEAD and the target. */
  base: string | null;
  files: ReviewFile[];
  /** Changed files not to review (lockfiles, generated code): out of `files`, shown folded. */
  skipped: ReviewFile[];
  error: string | null;
}

const INITIAL: ReviewState = {
  active: false,
  status: "idle",
  root: null,
  target: null,
  reloading: false,
  loads: 0,
  resolving: null,
  base: null,
  files: [],
  skipped: [],
  error: null,
};

/** The same files, in the same order and state: the list is kept so nothing recounts or redraws. */
function sameFiles(a: readonly ReviewFile[], b: readonly ReviewFile[]): boolean {
  return (
    a.length === b.length &&
    a.every((f, i) => f.path === b[i]!.path && f.kind === b[i]!.kind && f.oldRel === b[i]!.oldRel)
  );
}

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

/** The target chosen in this session, when storage could not keep it. */
let sessionChoice: { root: string; target: string } | null = null;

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
  if (root) sessionChoice = { root, target };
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

/** The target branch of the open merge request of `branch`, if GitLab has one; asked once per branch. */
const mergeRequestTargets = new Map<string, Promise<string | null>>();
function mergeRequestTarget(root: string, branch: string): Promise<string | null> {
  const key = `${root}\0${branch}`;
  let target = mergeRequestTargets.get(key);
  if (!target) {
    target = import("@/features/ade-gitlab/store")
      .then((m) => m.mergeRequestOfBranch(branch))
      .then(
        (mr) => mr?.targetBranch ?? null,
        () => null,
      );
    mergeRequestTargets.set(key, target);
    // A merge request opened later is found on a later load.
    void target.then((t) => t === null && setTimeout(() => mergeRequestTargets.delete(key), 120_000));
  }
  return target;
}

/** The first of `targets` that has a merge base with HEAD, tried one after the other. */
async function firstBase(targets: readonly string[]): Promise<{ target: string; base: string } | null> {
  for (const target of targets) {
    // oxlint-disable-next-line no-await-in-loop -- one git process at a time, stopping at the first target that exists
    const base = await mergeBase(target);
    if (base) return { target, base };
  }
  return null;
}

/**
 * The target and its merge base with HEAD: the chosen target, else the target branch of the
 * current branch's GitLab merge request, else the first candidate that exists.
 */
async function resolveBase(root: string): Promise<{ target: string; base: string } | null> {
  // Only a branch the user chose sticks: otherwise the target is looked for again each time, so
  // switching to another branch (another merge request) finds that one's target.
  const chosen = savedTarget(root) ?? (sessionChoice?.root === root ? sessionChoice.target : null);
  if (chosen) return firstBase([chosen]);
  const info = await call(commands.vcsBranchInfo(null)).catch(() => null);
  if (info?.head) {
    const target = await mergeRequestTarget(root, info.head);
    if (target) {
      const remote = info.upstream?.includes("/") ? info.upstream.slice(0, info.upstream.indexOf("/")) : "origin";
      const found = await firstBase([`${remote}/${target}`, target]);
      if (found) return found;
    }
  }
  return firstBase(TARGET_CANDIDATES);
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
    const end = debugSpan("review", "load");
    await loadOnce();
    end(`${useReview.getState().status}, ${useReview.getState().files.length} files`);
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
  if (useReview.getState().root !== root)
    useReview.setState({ root, target: null, files: [], skipped: [], base: null, status: "loading", error: null });
  // A reload keeps the loaded review shown (and marked in the editors) until the new one is there.
  if (useReview.getState().status !== "ready") useReview.setState({ status: "loading", error: null });
  useReview.setState({ reloading: true });
  try {
    const endResolve = debugSpan("review", "target");
    const resolved = await resolveBase(root);
    endResolve(resolved ? `${resolved.target} (merge base ${resolved.base.slice(0, 10)})` : "none found");
    if (!resolved) {
      useReview.setState({ status: "error", reloading: false, base: null, files: [], error: "noTarget" });
      return;
    }
    // The target shows while the changes load.
    if (resolved.base !== useReview.getState().base) useReview.setState({ resolving: resolved.target });
    const endDiff = debugSpan("review", "changed files");
    const [changed, status] = await Promise.all([
      call(commands.vcsDiffWithWorktree(null, resolved.base)),
      call(commands.vcsStatus()).catch(() => []),
    ]);
    endDiff(`${changed.length} against the base, ${status.length} in the status`);
    if (resolved.base !== useReview.getState().base) baseTexts.clear();
    const patterns = skippedPatterns(root);
    const all = reviewFiles(root, changed, status);
    const files = all.filter((f) => !isSkipped(f.rel, patterns));
    const skipped = all.filter((f) => isSkipped(f.rel, patterns));
    const endViewed = debugSpan("review", "viewed marks");
    await refreshViewed(root, files);
    endViewed();
    useReview.setState({
      status: "ready",
      reloading: false,
      loads: useReview.getState().loads + 1,
      target: resolved.target,
      resolving: null,
      base: resolved.base,
      files: sameFiles(useReview.getState().files, files) ? useReview.getState().files : files,
      skipped: sameFiles(useReview.getState().skipped, skipped) ? useReview.getState().skipped : skipped,
      error: null,
    });
  } catch (e) {
    debugEvent("review", `load failed: ${e instanceof Error ? e.message : String(e)}`);
    useReview.setState({
      status: "error",
      reloading: false,
      resolving: null,
      error: e instanceof Error ? e.message : String(e),
    });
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

/** Base texts kept for the editors (a few files open at a time), the oldest dropped first. */
const baseTexts = new Map<string, Promise<string>>();
const MAX_BASE_TEXTS = 32;

/**
 * The text of `file` at the review base: empty for a file that did not exist there. `keep`
 * false reads it without keeping it (counting every file of a review must not hold them all).
 */
export function baseText(
  file: ReviewFile,
  s: ReviewState = useReview.getState(),
  { keep = true }: { keep?: boolean } = {},
): Promise<string> {
  const { base, root } = s;
  if (!base || !root || file.kind === "added" || file.kind === "untracked") return Promise.resolve("");
  const atBase = joinPath(root, file.oldRel ?? file.rel);
  const key = `${base}\0${atBase}`;
  let text = baseTexts.get(key);
  if (text) {
    // Most recently used last.
    baseTexts.delete(key);
    baseTexts.set(key, text);
    return text;
  }
  text = call(commands.vcsFileAt(atBase, base)).then(
    (t) => t ?? "",
    () => "",
  );
  if (keep) {
    baseTexts.set(key, text);
    while (baseTexts.size > MAX_BASE_TEXTS) baseTexts.delete(baseTexts.keys().next().value!);
  }
  return text;
}

/** For tests. */
export function resetReview(): void {
  sessionChoice = null;
  baseTexts.clear();
  mergeRequestTargets.clear();
  useReview.setState(INITIAL);
}
