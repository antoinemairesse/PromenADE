/**
 * A merge request or an issue opened in an editor tab: its full REST shapes (pipeline,
 * approvals, threads, award emojis…), their API paths, and the pure helpers the page renders
 * with: GitLab references (`#12`, `!3`, `@ada`, `:tada:`) turned into links, the code a diff
 * thread is about, the CI status.
 */
import { projectPath, type GitLabProject, type GLKind, type GLUser } from "./model";

export interface GLLabel {
  name: string;
  color: string;
  text_color?: string;
  description?: string | null;
}

export type CiStatus =
  | "created"
  | "waiting_for_resource"
  | "preparing"
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "canceled"
  | "skipped"
  | "manual"
  | "scheduled";

export interface GLPipeline {
  id: number;
  status: CiStatus | string;
  web_url: string;
  ref?: string;
  sha?: string;
  duration?: number | null;
}

export interface GLJob {
  id: number;
  name: string;
  stage: string;
  status: CiStatus | string;
  web_url: string;
  duration?: number | null;
  allow_failure?: boolean;
}

export interface GLApprovals {
  approved: boolean;
  approvals_required: number;
  approvals_left: number;
  approved_by: { user: GLUser }[];
  user_has_approved: boolean;
  user_can_approve: boolean;
}

export interface GLPosition {
  base_sha: string;
  start_sha: string;
  head_sha: string;
  old_path: string | null;
  new_path: string | null;
  old_line: number | null;
  new_line: number | null;
}

export interface GLThreadNote {
  id: number;
  body: string;
  author: GLUser;
  created_at: string;
  system: boolean;
  type?: "DiffNote" | "DiscussionNote" | null;
  position?: GLPosition | null;
  resolvable?: boolean;
  resolved?: boolean;
  resolved_by?: GLUser | null;
}

export interface GLDiscussion {
  id: string;
  individual_note: boolean;
  notes: GLThreadNote[];
}

export interface GLAward {
  id: number;
  name: string;
  user: GLUser;
}

/** The fields of a merge request or an issue the page shows (`GET …/:iid`). */
export interface GLItemDetails {
  iid: number;
  title: string;
  description: string | null;
  state: "opened" | "closed" | "merged" | "locked" | string;
  draft?: boolean;
  author: GLUser;
  assignees?: GLUser[];
  reviewers?: GLUser[];
  labels: string[];
  milestone?: { title: string; web_url?: string } | null;
  web_url: string;
  created_at: string;
  updated_at: string;
  source_branch?: string;
  target_branch?: string;
  head_pipeline?: GLPipeline | null;
  detailed_merge_status?: string;
  has_conflicts?: boolean;
  merged_by?: GLUser | null;
  closed_by?: GLUser | null;
  due_date?: string | null;
}

export interface GLFileDiff {
  old_path: string;
  new_path: string;
  diff: string;
}

const listPath = (kind: GLKind) => (kind === "mr" ? "merge_requests" : "issues");

/** Files per page of a merge request's diffs, and how many pages the threads' code may need. */
export const DIFF_PAGE = 50;
export const DIFF_PAGES_MAX = 4;

/** `projects/…/merge_requests/3`. */
export const itemPath = (p: GitLabProject, kind: GLKind, iid: number) => `${projectPath(p)}/${listPath(kind)}/${iid}`;

export const paths = {
  item: itemPath,
  discussions: (p: GitLabProject, kind: GLKind, iid: number) => `${itemPath(p, kind, iid)}/discussions?per_page=100`,
  newDiscussion: (p: GitLabProject, kind: GLKind, iid: number) => `${itemPath(p, kind, iid)}/discussions`,
  reply: (p: GitLabProject, kind: GLKind, iid: number, discussion: string) =>
    `${itemPath(p, kind, iid)}/discussions/${discussion}/notes`,
  resolve: (p: GitLabProject, iid: number, discussion: string, resolved: boolean) =>
    `${itemPath(p, "mr", iid)}/discussions/${discussion}?resolved=${resolved}`,
  /** The award emojis of the item (`note` null) or of one of its comments. */
  awards: (p: GitLabProject, kind: GLKind, iid: number, note: number | null) =>
    `${itemPath(p, kind, iid)}${note === null ? "" : `/notes/${note}`}/award_emoji`,
  approvals: (p: GitLabProject, iid: number) => `${itemPath(p, "mr", iid)}/approvals`,
  approve: (p: GitLabProject, iid: number, approve: boolean) =>
    `${itemPath(p, "mr", iid)}/${approve ? "approve" : "unapprove"}`,
  jobs: (p: GitLabProject, pipeline: number) => `${projectPath(p)}/pipelines/${pipeline}/jobs?per_page=100`,
  /** A page of the merge request's file diffs (a big one has thousands: never all of them). */
  diffs: (p: GitLabProject, iid: number, page = 1) =>
    `${itemPath(p, "mr", iid)}/diffs?per_page=${DIFF_PAGE}${page > 1 ? `&page=${page}` : ""}`,
  rawFile: (p: GitLabProject, path: string, ref: string) =>
    `${projectPath(p)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`,
  /** The item with its labels' colours (`with_labels_details`): only the labels it has. */
  labelsOf: (p: GitLabProject, kind: GLKind, iid: number) =>
    `${projectPath(p)}/${listPath(kind)}?iids[]=${iid}&with_labels_details=true&per_page=1`,
  relatedMrs: (p: GitLabProject, iid: number) => `${itemPath(p, "issue", iid)}/related_merge_requests`,
  closingIssues: (p: GitLabProject, iid: number) => `${itemPath(p, "mr", iid)}/closes_issues`,
  /** An image or a file uploaded to a comment (`/uploads/<secret>/<name>` in its Markdown). */
  upload: (p: GitLabProject, upload: string) => {
    const [, secret, name] = /^\/uploads\/([^/]+)\/(.+)$/.exec(upload) ?? [];
    return secret && name ? `${projectPath(p)}/uploads/${secret}/${name}` : null;
  },
};

/** The project's web page: `https://host/group/project`. */
export const webUrl = (p: GitLabProject) => `https://${p.host}/${p.path}`;

/** A web link to one of the project's merge requests or issues, as an item page opens it. */
export function itemOfUrl(p: GitLabProject, href: string): { kind: GLKind; iid: number } | null {
  const base = webUrl(p).toLowerCase();
  const url = href.split(/[?#]/)[0]!;
  if (!url.toLowerCase().startsWith(`${base}/-/`)) return null;
  const m = /^\/-\/(merge_requests|issues)\/(\d+)\/?$/.exec(url.slice(base.length));
  return m ? { kind: m[1] === "issues" ? "issue" : "mr", iid: Number(m[2]) } : null;
}

/** The emojis GitLab's award picker offers first, and the ones in the seeded comments. */
export const EMOJIS: Record<string, string> = {
  thumbsup: "👍",
  thumbsdown: "👎",
  smile: "😄",
  laughing: "😆",
  tada: "🎉",
  confused: "😕",
  heart: "❤️",
  rocket: "🚀",
  eyes: "👀",
  white_check_mark: "✅",
  "100": "💯",
  fire: "🔥",
  clap: "👏",
  thinking: "🤔",
  pray: "🙏",
  warning: "⚠️",
  bug: "🐛",
  sparkles: "✨",
};

/** The emojis offered in the picker, most used first. */
export const PICKER = ["thumbsup", "thumbsdown", "smile", "tada", "confused", "heart", "rocket", "eyes"];

export const emojiOf = (name: string) => EMOJIS[name] ?? `:${name}:`;

/** Award emojis grouped by name, in the order they were first given. */
export function groupAwards(awards: readonly GLAward[], me: string | null) {
  const groups = new Map<string, { name: string; users: GLUser[]; mine: GLAward | null }>();
  for (const a of awards) {
    const g = groups.get(a.name) ?? { name: a.name, users: [], mine: null };
    g.users.push(a.user);
    if (me && a.user.username === me) g.mine = a;
    groups.set(a.name, g);
  }
  return [...groups.values()];
}

/**
 * GitLab Flavored Markdown's references as links: `#12` (issue), `!3` (merge request), `@ada`
 * (user), `:tada:` (emoji), and uploads (`/uploads/…`) made absolute. Code (fenced or inline) is
 * left alone.
 */
export function linkReferences(text: string, p: GitLabProject): string {
  const base = webUrl(p);
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part
        .replace(/(^|[\s(])#(\d+)\b/g, (_, pre: string, n: string) => `${pre}[#${n}](${base}/-/issues/${n})`)
        .replace(/(^|[\s(])!(\d+)\b/g, (_, pre: string, n: string) => `${pre}[!${n}](${base}/-/merge_requests/${n})`)
        .replace(
          /(^|[\s(])@([A-Za-z0-9_][A-Za-z0-9_.-]*[A-Za-z0-9_])/g,
          (_, pre: string, user: string) => `${pre}[@${user}](https://${p.host}/${user})`,
        )
        .replace(/:([a-z0-9_+-]+):/g, (all, name: string) => EMOJIS[name] ?? all)
        .replace(/\]\((\/uploads\/[^)\s]+)\)/g, (all, upload: string, offset: number, whole: string) =>
          // Images stay relative: the page loads them through glab (the project may be private).
          whole[whole.lastIndexOf("[", offset) - 1] === "!" ? all : `](${base}${upload})`,
        );
    })
    .join("");
}

/** One line of a unified diff, with its numbers in the old and the new file. */
export interface DiffLine {
  kind: "+" | "-" | " ";
  text: string;
  old: number | null;
  new: number | null;
}

export function parseDiff(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  const rows = diff.split("\n");
  if (rows.at(-1) === "") rows.pop();
  for (const raw of rows) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (raw.startsWith("\\")) continue;
    const kind = raw[0];
    if (kind === "+") lines.push({ kind: "+", text: raw.slice(1), old: null, new: newLine++ });
    else if (kind === "-") lines.push({ kind: "-", text: raw.slice(1), old: oldLine++, new: null });
    else if (kind === " " || (raw === "" && lines.length))
      lines.push({ kind: " ", text: raw.slice(1), old: oldLine++, new: newLine++ });
  }
  return lines;
}

/** The lines a diff thread is about: its line and up to `context` lines above, from the diff. */
export function diffSnippet(lines: readonly DiffLine[], position: GLPosition, context = 3): DiffLine[] | null {
  const at = lines.findIndex((l) =>
    position.new_line !== null ? l.new === position.new_line : l.old === position.old_line && l.kind !== "+",
  );
  return at < 0 ? null : lines.slice(Math.max(0, at - context), at + 1);
}

/** The same from the file's text (a thread on code the diff no longer shows). */
export function fileSnippet(text: string, line: number, context = 3): DiffLine[] {
  const all = text.split("\n");
  const from = Math.max(1, line - context);
  return all.slice(from - 1, line).map((t, i) => ({ kind: " ", text: t, old: null, new: from + i }));
}

/** The pipeline status's look: an icon and a tone. */
export function ciLook(status: string): { icon: string; tone: "ok" | "bad" | "busy" | "idle" } {
  switch (status) {
    case "success":
      return { icon: "success", tone: "ok" };
    case "failed":
      return { icon: "ci-failed", tone: "bad" };
    case "running":
    case "pending":
    case "preparing":
    case "waiting_for_resource":
    case "created":
      return { icon: "ci-pending", tone: "busy" };
    default:
      return { icon: "ci-skipped", tone: "idle" };
  }
}

/** The pipeline's jobs by stage, the stages in the order their first job ran. */
export function stagesOf(jobs: readonly GLJob[]): { stage: string; jobs: GLJob[] }[] {
  const stages = new Map<string, GLJob[]>();
  for (const job of [...jobs].sort((a, b) => a.id - b.id)) {
    stages.set(job.stage, [...(stages.get(job.stage) ?? []), job]);
  }
  return [...stages].map(([stage, list]) => ({ stage, jobs: list }));
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa` as red, green, blue (0-255); null for anything else. */
function hexRgb(color: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  const n = parseInt(hex.slice(0, 6), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Readable text on a label's colour, when GitLab does not say: whichever of near-black and
 * white contrasts more with it (WCAG), whatever the IDE theme.
 */
export function labelText(color: string): string {
  const rgb = hexRgb(color);
  if (!rgb) return "#fff";
  // Equal contrast with #1f1f1f (L ≈ 0.0137) and white (L = 1) at L ≈ 0.19.
  return luminance(rgb) > 0.19 ? "#1f1f1f" : "#fff";
}

/** The neutral colour of a label GitLab gave none for (or one it can't be read in). */
export const LABEL_FALLBACK = "#6b7280";

/** A label's fill and text: GitLab's colours, or a readable pair when they are missing or bad. */
export function labelColors(label: Pick<GLLabel, "color" | "text_color"> | undefined): {
  background: string;
  color: string;
} {
  const background = label && hexRgb(label.color) ? label.color : LABEL_FALLBACK;
  const given = label?.text_color && hexRgb(label.text_color) ? label.text_color : null;
  return { background, color: given ?? labelText(background) };
}

/** A scoped label (`priority::high`) as its scope and value; null for a plain one. */
export function scopedLabel(name: string): { scope: string; value: string } | null {
  const at = name.lastIndexOf("::");
  if (at <= 0 || at + 2 >= name.length) return null;
  return { scope: name.slice(0, at), value: name.slice(at + 2) };
}
