/**
 * Files not to review: lockfiles, generated and minified code, build output. They stay out of
 * the review's list (folded at its end), of the line counts and of the AI review, whose prompt
 * tells the agent to leave them out of the diff. The patterns can be changed per project.
 */
import { create } from "zustand";
import { formatExcluded } from "@/platform/formatGuard";
import { tx } from "@/platform/i18n";
import { promptInput } from "@/workbench/inputDialogs";

/**
 * A pattern without `/` matches a file or folder name (`*.min.js`, `generated`); one with `/`
 * the repository-relative path or a folder containing it (`src/gen/**`). Migrations are not in
 * the list: written by hand, they are often what most needs a review.
 */
export const DEFAULT_SKIPPED: readonly string[] = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "Pipfile.lock",
  "uv.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
  "gradle.lockfile",
  "packages.lock.json",
  "*.min.js",
  "*.min.css",
  "*.map",
  "*.snap",
  "__snapshots__",
  "dist",
  "node_modules",
  "vendor",
  "generated",
  "__generated__",
  "*.generated.*",
  "*.g.dart",
  "*.pb.go",
  "*_pb2.py",
  "*.Designer.cs",
];

const key = (root: string) => `promenade.review.skipped:${root}`;

/** Bumped when a project's patterns change, so the review reloads. */
export const useSkipped = create<{ version: number }>(() => ({ version: 0 }));

/** The project's patterns: the defaults until changed. */
export function skippedPatterns(root: string): readonly string[] {
  try {
    const saved = localStorage.getItem(key(root));
    if (saved !== null) return JSON.parse(saved) as string[];
  } catch {
    // Unreadable: the defaults.
  }
  return DEFAULT_SKIPPED;
}

/** Saves the project's patterns; null goes back to the defaults. */
export function setSkippedPatterns(root: string, patterns: readonly string[] | null): void {
  try {
    if (patterns === null) localStorage.removeItem(key(root));
    else localStorage.setItem(key(root), JSON.stringify(patterns));
  } catch {
    // Storage unavailable: the change holds for this session only through the reload below.
  }
  useSkipped.setState((s) => ({ version: s.version + 1 }));
}

/** Whether `rel` (repository-relative, with `/`) is not to review. */
export function isSkipped(rel: string, patterns: readonly string[]): boolean {
  return patterns.length > 0 && formatExcluded(rel, null, patterns);
}

/** `patterns` as git pathspecs leaving them out of a diff, for the agent's command. */
export function excludePathspecs(patterns: readonly string[]): string[] {
  const quote = (s: string) => `':(exclude,glob)${s.replace(/'/g, "")}'`;
  return patterns.flatMap((raw) => {
    const p = raw
      .trim()
      .replace(/^\.?\/+/, "")
      .replace(/\/+$/, "");
    if (!p) return [];
    if (!p.includes("/")) return [quote(`**/${p}`), quote(`**/${p}/**`)];
    return p.endsWith("**") ? [quote(p)] : [quote(p), quote(`${p}/**`)];
  });
}

const parse = (text: string) =>
  text
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean);

/** Asks for the project's patterns; "default" restores the built-in list. */
export async function editSkipped(root: string | null): Promise<void> {
  if (!root) return;
  const text = await promptInput({
    title: tx("Files Not to Review"),
    label: tx("Patterns, separated by commas"),
    initial: skippedPatterns(root).join(", "),
    hint: tx(
      "A name (*.lock, generated) or a path (src/gen/**). Empty: every file is reviewed. Type default for the built-in list.",
    ),
    validate: () => null,
  });
  if (text === null) return;
  setSkippedPatterns(root, text.trim().toLowerCase() === "default" ? null : parse(text));
}
