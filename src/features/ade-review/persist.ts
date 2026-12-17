/**
 * The AI review kept across restarts: its plan and its notes are saved in the project, one file
 * per branch and target (`.openidea/promenade/reviews/`, kept out of Git), and shown again when
 * the review of that branch loads after a restart. Another branch's review is put away when the
 * review moves to that branch, and comes back with it. Notes keep the lines they had when saved
 * (the code may have moved since); those of files no longer in the review are dropped.
 */
import { call, commands } from "@/platform/ipc";
import { useAnnotations, type Annotation } from "./annotations";
import { joinPath, pathKey, samePath } from "./model";
import { usePlan, type ReviewPlan } from "./plan";
import { useReview } from "./store";
import { contentHash } from "./viewed";

const VERSION = 1;
/** Writes wait for the agent to pause: it sends notes file by file. */
export const WRITE_DELAY_MS = 800;
const DIR = ".openidea/promenade";

interface SavedNote {
  /** Relative to the repository root, with `/`. */
  path: string;
  line: number;
  endLine: number;
  text: string;
  kind: Annotation["kind"];
  level?: Annotation["level"];
}

export interface SavedReview {
  version: number;
  branch: string;
  target: string;
  savedMs: number;
  /** Paths relative to the repository root. */
  plan: ReviewPlan | null;
  notes: SavedNote[];
}

/** The file keeping the review of `branch` against `target` in `root`. */
export function reviewFile(root: string, branch: string, target: string): string {
  const name = `${branch}__${target}`.replace(/[^\w.-]+/g, "_").slice(0, 80);
  return joinPath(root, `${DIR}/reviews/${name}-${contentHash(`${branch}\0${target}`)}.json`);
}

function relTo(root: string, path: string): string {
  const base = pathKey(root).replace(/\/+$/, "") + "/";
  const key = pathKey(path);
  return key.startsWith(base) ? path.replace(/\\/g, "/").slice(base.length) : path;
}

const isAbsolute = (p: string) => /^([a-zA-Z]:)?[\\/]/.test(p);
const absIn = (root: string, p: string) => (isAbsolute(p) ? p : joinPath(root, p));

/** The review in memory as saved: paths relative to `root`. */
export function toSaved(
  root: string,
  branch: string,
  target: string,
  plan: ReviewPlan | null,
  notes: readonly Annotation[],
): SavedReview {
  return {
    version: VERSION,
    branch,
    target,
    savedMs: Date.now(),
    plan: plan && {
      ...plan,
      risks: plan.risks.map((r) => ({ ...r, path: r.path && relTo(root, r.path) })),
      files: plan.files.map((f) => ({ ...f, path: relTo(root, f.path) })),
    },
    notes: notes.map(({ id: _, ...n }) => ({ ...n, path: relTo(root, n.path) })),
  };
}

let restored = 0;

/**
 * A saved review back in memory, in `root`: the notes of files not in `files` dropped, each note
 * with a new id (they must not meet the ids of notes added later).
 */
export function fromSaved(
  root: string,
  saved: SavedReview,
  files: readonly string[],
): { plan: ReviewPlan | null; notes: Annotation[] } {
  const inReview = new Set(files.map(pathKey));
  const run = ++restored;
  const plan = saved.plan && {
    summary: saved.plan.summary ?? null,
    overview: saved.plan.overview ?? null,
    risks: (saved.plan.risks ?? []).map((r) => ({ ...r, path: r.path && absIn(root, r.path) })),
    files: (saved.plan.files ?? [])
      .map((f) => ({ ...f, path: absIn(root, f.path) }))
      .filter((f) => inReview.has(pathKey(f.path))),
  };
  const notes = (saved.notes ?? [])
    .map((n, i) => ({ ...n, id: `s${run}-${i}`, path: absIn(root, n.path) }))
    .filter((n) => inReview.has(pathKey(n.path)));
  return { plan, notes };
}

function parse(text: string | null | undefined): SavedReview | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as SavedReview;
    return value && value.version === VERSION && Array.isArray(value.notes) ? value : null;
  } catch {
    return null;
  }
}

interface Place {
  root: string;
  branch: string;
  target: string;
  file: string;
}

const hasReview = () => usePlan.getState().plan !== null || useAnnotations.getState().items.length > 0;

/** Saves the AI review and restores it as the review loads; returns how to stop. */
export function followReviewPersistence(): () => void {
  /** Where the review shown now is (the branch and target loaded). */
  let place: Place | null = null;
  /** Where the AI review in memory belongs: saved there. */
  let owner: Place | null = null;
  let restoring = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;
  let identifying = 0;
  let loads = -1;
  const ignored = new Set<string>();

  const write = async (to: Place) => {
    const { plan } = usePlan.getState();
    const notes = useAnnotations.getState().items;
    const text = JSON.stringify(toSaved(to.root, to.branch, to.target, plan, notes), null, 1);
    try {
      if (!ignored.has(to.root)) {
        // The folder is the IDE's own: out of the changes to commit.
        await call(commands.vcsWritePatch(joinPath(to.root, `${DIR}/.gitignore`), "*\n", null));
        ignored.add(to.root);
      }
      await call(commands.vcsWritePatch(to.file, text, null));
    } catch {
      // Not writable (a read-only checkout): the review lasts for this session.
    }
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending || !owner) return;
    pending = false;
    void write(owner);
  };

  const changed = () => {
    if (restoring) return;
    if (!owner) {
      // Nothing to keep yet, or the review's branch is not known yet: saved once it is.
      if (!place || !hasReview()) {
        pending = hasReview();
        return;
      }
      owner = place;
    }
    pending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY_MS);
  };

  const restore = async (to: Place) => {
    const [text] = await call(commands.fsReadTexts([to.file])).catch(() => [null]);
    if (place !== to) return;
    const saved = parse(text);
    // An AI review that started meanwhile is newer than the saved one.
    if (!saved || hasReview()) {
      if (hasReview()) changed();
      return;
    }
    const { plan, notes } = fromSaved(
      to.root,
      saved,
      useReview.getState().files.map((f) => f.path),
    );
    restoring = true;
    try {
      usePlan.setState({ plan });
      useAnnotations.setState((s) => ({ items: notes, open: s.all ? notes.map((a) => a.id) : [] }));
    } finally {
      restoring = false;
    }
    owner = to;
  };

  const identify = async () => {
    const s = useReview.getState();
    if (s.status !== "ready" || !s.root || !s.target || s.loads === loads) return;
    loads = s.loads;
    const run = ++identifying;
    const info = await call(commands.vcsBranchInfo(null)).catch(() => null);
    const after = useReview.getState();
    if (run !== identifying || after.root !== s.root || after.target !== s.target) return;
    const branch = info?.head ?? "HEAD";
    const file = reviewFile(s.root, branch, s.target);
    if (place && samePath(place.file, file)) return;
    const next: Place = { root: s.root, branch, target: s.target, file };
    if (owner && !samePath(owner.file, file)) {
      // The review moved to another branch (or project): its AI review is put away.
      flush();
      owner = null;
      restoring = true;
      try {
        usePlan.setState({ plan: null });
        useAnnotations.setState({ items: [], open: [] });
      } finally {
        restoring = false;
      }
    }
    place = next;
    await restore(next);
  };

  const offReview = useReview.subscribe(() => void identify());
  const offPlan = usePlan.subscribe(changed);
  const offNotes = useAnnotations.subscribe((s, prev) => {
    if (s.items !== prev.items) changed();
  });
  void identify();
  return () => {
    flush();
    offReview();
    offPlan();
    offNotes();
  };
}
