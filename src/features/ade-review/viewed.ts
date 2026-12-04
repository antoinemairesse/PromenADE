/**
 * Viewed files, as in a GitLab merge request: a file marked viewed stays viewed until a new
 * commit changes it. Each mark keeps a hash of the file as committed at HEAD when it was
 * marked; a mark whose file differs at HEAD now is dropped. Uncommitted edits keep the mark.
 * Kept per repository, across restarts.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { joinPath, type ReviewFile } from "./model";

/** Repository-relative path → hash of the file at HEAD when marked viewed. */
export type ViewedMarks = Readonly<Record<string, string>>;

interface ViewedState {
  root: string | null;
  marks: ViewedMarks;
}

export const useViewed = create<ViewedState>(() => ({ root: null, marks: {} }));

const storageKey = (root: string) => `promenade.review.viewed:${root}`;

function savedMarks(root: string): ViewedMarks {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(root)) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as ViewedMarks) : {};
  } catch {
    return {};
  }
}

function save(root: string, marks: ViewedMarks): void {
  useViewed.setState({ root, marks });
  try {
    if (Object.keys(marks).length) localStorage.setItem(storageKey(root), JSON.stringify(marks));
    else localStorage.removeItem(storageKey(root));
  } catch {
    // Storage full or unavailable: the marks stay for this session.
  }
}

/** The marks of `root`, read from storage when the repository changed. */
function marksOf(root: string): ViewedMarks {
  const s = useViewed.getState();
  return s.root === root ? s.marks : savedMarks(root);
}

/** A short hash of `text` (cyrb53): enough to tell two versions of a file apart. */
export function contentHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The hash of `rel` as committed at HEAD; that of "" when HEAD does not have it. */
async function headHash(root: string, rel: string): Promise<string> {
  const text = await call(commands.vcsFileAt(joinPath(root, rel), "HEAD")).catch(() => null);
  return contentHash(text ?? "");
}

export async function setViewed(root: string, file: ReviewFile, viewed: boolean): Promise<void> {
  const hash = viewed ? await headHash(root, file.rel) : null;
  const { [file.rel]: _old, ...rest } = marksOf(root);
  save(root, hash === null ? rest : { ...rest, [file.rel]: hash });
}

export const isViewed = (rel: string, s: ViewedState = useViewed.getState()) => rel in s.marks;

/**
 * Brings the marks of `root` in step with the review's `files`: drops those of files no longer
 * in the review, and of files a commit has changed since they were marked.
 */
export async function refreshViewed(root: string, files: readonly ReviewFile[]): Promise<void> {
  const marks = marksOf(root);
  const kept = await Promise.all(
    files.filter((f) => f.rel in marks).map(async (f) => [f.rel, marks[f.rel]!, await headHash(root, f.rel)] as const),
  );
  // Marks set while the hashes were read stay.
  const now = marksOf(root);
  const next: Record<string, string> = {};
  for (const [rel, hash, head] of kept) if (now[rel] === hash && head === hash) next[rel] = hash;
  for (const [rel, hash] of Object.entries(now)) if (marks[rel] !== hash) next[rel] = hash;
  save(root, next);
}

/** For tests. */
export const resetViewed = () => useViewed.setState({ root: null, marks: {} });
