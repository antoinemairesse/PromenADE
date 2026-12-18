/**
 * The Review tool window: the files that changed against the target branch, as the Changes
 * tab of a GitLab merge request lists them. Choosing one opens it in the editor, where its
 * changes are marked. Each file can be marked viewed, as in GitLab. Once an agent has sent its
 * review plan, the files come in the order it recommends with their risk, their mark out of 10
 * and how many of their blocks of changes it explained, the trivial ones folded away; tests
 * always come apart, last. The AI review's block opens the merge request page.
 */
import type { ChangeKind } from "@/bindings";
import { useEffect, useState } from "react";
import { useEditorRegistry } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Button, Checkbox, EmptyState, Icon, IconButton, Spinner, T, fileIconName } from "@/ui";
import { editorService, usePaneShown } from "@/workbench/contributions";
import { pathKey, samePath, type ReviewFile } from "./model";
import { chooseTarget } from "./target";
import { startReview, useReview } from "./store";
import { setViewed, useViewed } from "./viewed";
import { annotationsOf, useAnnotations } from "./annotations";
import { JobProgress } from "@/features/ade-agent/JobProgress";
import { enableIdeMcp, useIdeMcp } from "@/features/ade-agent/ideMcp";
import { useJobs } from "@/features/ade-agent/session";
import { projectDrafts, sendDrafts, useDrafts } from "@/features/ade-comment/drafts";
import { languageName, updateNotes, useReviewLanguage } from "./aiReview";
import { useLineStats, type LineStats } from "./stats";
import { unexplained } from "./blocks";
import { openMergeRequestPage } from "./mergeRequest";
import {
  changedSinceReview,
  clearPlan,
  groupFiles,
  scoreLevel,
  usePlan,
  type PlanFile,
  type PlannedFile,
  type Risk,
} from "./plan";
import styles from "./ReviewView.module.css";

const KIND_COLOR: Record<ChangeKind, string> = {
  added: "var(--vcs-added)",
  untracked: "var(--vcs-added)",
  modified: "var(--vcs-modified)",
  renamed: "var(--vcs-modified)",
  deleted: "var(--vcs-deleted)",
  conflicted: "var(--vcs-conflict)",
  ignored: "var(--vcs-ignored)",
};

/** Rows shown at first, and added by "Show more". */
const ROWS_STEP = 300;
/** Past this many files, the review asks whether the target branch is the right one. */
const MANY_FILES = 1000;

export function openReviewFile(file: ReviewFile): void {
  if (file.kind === "deleted") return;
  void editorService().openFile(file.path);
}

/** The window is narrow: the level alone, the full label as tooltip. */
const RISK_SHORT: Record<Risk, () => string> = {
  high: () => tx("High"),
  medium: () => tx("Medium"),
  low: () => tx("Low"),
  trivial: () => tx("Trivial"),
};

const RISK_LABEL: Record<Risk, () => string> = {
  high: () => tx("High risk"),
  medium: () => tx("Medium risk"),
  low: () => tx("Low risk"),
  trivial: () => tx("Trivial"),
};

/** The reviewer's mark for a file's changes, coloured from red (poor) to green (good). */
function ScoreBadge({ score }: { score: number }) {
  return (
    <span
      className={styles.score}
      data-level={scoreLevel(score)}
      aria-label={tx`Quality ${score}/10`}
      data-tooltip={tx("Quality of the change, as the AI reviewer marked it")}
    >
      {score}/10
    </span>
  );
}

/** Rows standing in for the files while the review loads, each as wide as a file name might be (%). */
const SKELETON_WIDTHS = [62, 78, 48, 70, 56, 66];

function SkeletonRows() {
  return (
    <ul className={styles.skeleton} aria-hidden="true">
      {SKELETON_WIDTHS.map((width, i) => (
        <li key={width} className={styles.skeletonRow} style={{ animationDelay: `${i * 90}ms` }}>
          <span className={styles.skeletonIcon} />
          <span className={styles.skeletonBar} style={{ width: `${width}%` }} />
        </li>
      ))}
    </ul>
  );
}

function FileRow({
  file,
  entry,
  step,
  explained,
  comments,
  stats,
  current,
  viewed,
  root,
}: {
  file: ReviewFile;
  entry: PlanFile | null;
  step: number | null;
  /** Blocks of changes explained, out of all; null when nobody explains this review. */
  explained: readonly [number, number] | null;
  comments: number;
  stats: LineStats | undefined;
  current: boolean;
  viewed: boolean;
  root: string;
}) {
  const slash = file.rel.lastIndexOf("/");
  const name = file.rel.slice(slash + 1);
  const dir = slash < 0 ? "" : file.rel.slice(0, slash);
  return (
    <li className={styles.item} data-viewed={viewed || undefined}>
      <button
        type="button"
        className={styles.row}
        aria-current={current || undefined}
        disabled={file.kind === "deleted"}
        onClick={() => openReviewFile(file)}
        data-tooltip={file.rel}
      >
        <span className={styles.line}>
          <span className={styles.ident}>
            {step !== null && <span className={styles.step}>{step}</span>}
            <Icon name={fileIconName(name, file.path)} size={16} />
            <span className={styles.name} style={{ color: KIND_COLOR[file.kind] }}>
              {name}
            </span>
            {dir && <span className={styles.dir}>{dir}</span>}
          </span>
          <span className={styles.meta}>
            {comments > 0 && (
              <span
                className={styles.comments}
                aria-label={comments === 1 ? tx("1 comment") : tx`${comments} comments`}
                data-tooltip={comments === 1 ? tx("1 comment not sent") : tx`${comments} comments not sent`}
              >
                <Icon name="review-comment" size={12} />
                {comments}
              </span>
            )}
            {stats && (stats.added > 0 || stats.removed > 0) && (
              <span className={styles.stats} aria-label={tx`${stats.added} lines added, ${stats.removed} removed`}>
                {stats.added > 0 && <span className={styles.added}>+{stats.added}</span>}
                {stats.removed > 0 && <span className={styles.removed}>−{stats.removed}</span>}
              </span>
            )}
            {explained && explained[1] > 0 && (
              <span
                className={styles.notes}
                data-done={explained[0] === explained[1] || undefined}
                aria-label={tx`${explained[0]}/${explained[1]} explained`}
                data-tooltip={tx("Blocks of changes explained between the lines")}
              >
                {explained[0]}/{explained[1]}
              </span>
            )}
            {entry && (entry.risk !== "trivial" || entry.score !== undefined) && (
              <span className={styles.badges}>
                {entry.risk !== "trivial" && (
                  <span className={styles.risk} data-risk={entry.risk} data-tooltip={RISK_LABEL[entry.risk]()}>
                    {RISK_SHORT[entry.risk]()}
                  </span>
                )}
                {entry.score !== undefined && <ScoreBadge score={entry.score} />}
              </span>
            )}
          </span>
        </span>
        {entry?.focus && <span className={styles.focus}>{tx`Check: ${entry.focus}`}</span>}
      </button>
      <Checkbox
        className={styles.viewed}
        checked={viewed}
        onChange={(on) => void setViewed(root, file, on)}
        aria-label={tx`Viewed: ${file.rel}`}
      />
    </li>
  );
}

export function ReviewView() {
  const project = useProject((s) => s.project);
  const { active, status, target, files, skipped, error, root, resolving, reloading } = useReview();
  const marks = useViewed((s) => (s.root === root ? s.marks : null));
  const viewedCount = marks ? files.filter((f) => f.rel in marks).length : 0;
  const current = useEditorRegistry((s) => s.active?.ctx.path ?? null);
  const plan = usePlan((s) => s.plan);
  const notes = useAnnotations((s) => s.items);
  const allNotesOpen = useAnnotations((s) => s.all);
  const drafts = useDrafts((s) => s.drafts);
  const sending = useDrafts((s) => s.sending);
  const unsent = projectDrafts(drafts);
  const lineStats = useLineStats((s) => s.stats);
  const reviewing = useJobs((s) => !!s.jobs.review);
  const commenting = useJobs((s) => !!s.jobs.comments);
  const language = useReviewLanguage((s) => s.language);
  const ideMcp = useIdeMcp();
  const shown = usePaneShown();
  const isGit = !!project?.isGit;
  useEffect(() => {
    if (shown && isGit && !active) void startReview();
  }, [shown, isGit, active]);
  const [showTrivial, setShowTrivial] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  // A large merge request lists its files a few hundred at a time: thousands of rows freeze the window.
  const [shownRows, setShownRows] = useState(ROWS_STEP);
  const groups = groupFiles(files, plan);
  const trivial = groups.trivial;
  const explainedOf = (path: string): readonly [number, number] | null => {
    const blocks = lineStats[path]?.blocks;
    if (!plan || !blocks) return null;
    return [blocks.length - unexplained(blocks, annotationsOf(path, notes)).length, blocks.length];
  };
  const row = (p: PlannedFile) => (
    <FileRow
      key={p.file.rel}
      file={p.file}
      entry={p.entry}
      step={p.step}
      explained={explainedOf(p.file.path)}
      comments={drafts.filter((d) => samePath(d.path, p.file.path)).length}
      stats={lineStats[p.file.path]}
      root={root!}
      viewed={!!marks && p.file.rel in marks}
      current={current !== null && samePath(p.file.path, current)}
    />
  );

  // Files the AI review is done with (their notes sent, or nothing worth a note), or whose every
  // block it explained, out of those with changes.
  const reviewedKeys = new Set((plan?.files ?? []).filter((f) => f.reviewed !== undefined).map((f) => pathKey(f.path)));
  const annotated = (() => {
    if (!reviewing) return null;
    let done = 0;
    let total = 0;
    for (const f of files) {
      const blocks = lineStats[f.path]?.blocks;
      if (!blocks?.length) continue;
      total++;
      if (reviewedKeys.has(pathKey(f.path)) || !unexplained(blocks, annotationsOf(f.path, notes)).length) done++;
    }
    return { done, total, label: tx`${done}/${total} files annotated` };
  })();
  // Files changed since the AI review was done with them: their notes may be out of date.
  const hashes = new Map(Object.entries(lineStats).map(([path, s]) => [pathKey(path), s.hash]));
  const changed = reviewing ? [] : changedSinceReview(plan, (path) => hashes.get(pathKey(path)));

  if (!project?.isGit) return <EmptyState title={tx("No Git repository in this project")} />;
  // Opening the window is asking for the review: it starts on its own.
  if (!active)
    return (
      <div className={styles.view} role="status" aria-label={tx("Loading the review")}>
        <SkeletonRows />
      </div>
    );

  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <span className={styles.summary}>
          {status === "ready" && target
            ? tx`${files.length} files changed against ${target}`
            : status === "error"
              ? error === "noTarget"
                ? tx("No target branch found")
                : tx("The review could not be loaded")
              : resolving
                ? tx`Loading the changes against ${resolving}…`
                : tx("Looking for the target branch…")}
        </span>
        {files.length > 0 && (
          <span className={styles.progress} data-done={viewedCount === files.length || undefined}>
            {tx`${viewedCount}/${files.length} viewed`}
          </span>
        )}
        {(status === "loading" || reloading) && <Spinner size={14} />}
        <IconButton icon="toolwindow-agents" action="promenade.review.ai" />
        <IconButton icon="expand-all" action="promenade.review.annotations.expandAll" pressed={allNotesOpen} />
        <IconButton icon="refresh" action="promenade.review.refresh" />
        <IconButton icon="branch" action="promenade.review.setTarget" />
        <IconButton icon="close" action="promenade.review.stop" />
      </div>
      {status === "error" ? (
        <EmptyState
          title={error === "noTarget" ? tx("No target branch found") : tx("The review could not be loaded")}
          actions={<Button onClick={() => void chooseTarget()}>{tx("Choose Target Branch…")}</Button>}
        >
          {error === "noTarget" ? <T>Choose the branch this one will be merged into.</T> : error}
        </EmptyState>
      ) : status === "ready" && !files.length && !skipped.length ? (
        <EmptyState title={tx("No changes against the target branch")} />
      ) : (
        <div className={styles.body}>
          {!ideMcp && status === "ready" && (
            <div className={styles.mcpOff} role="note">
              <Icon name="warning" size={14} />
              <span className={styles.mcpOffText}>
                {tx("The IDE's MCP server is off: the AI review can't show up here.")}
              </span>
              <button type="button" className={styles.mcpOn} onClick={() => void enableIdeMcp()}>
                {tx("Turn On")}
              </button>
            </div>
          )}
          {changed.length > 0 && (
            <div className={styles.stale} role="note">
              <Icon name="refresh" size={14} />
              <span
                className={styles.mcpOffText}
                data-tooltip={changed.map((f) => files.find((r) => samePath(r.path, f.path))?.rel ?? f.path).join("\n")}
              >
                {changed.length === 1
                  ? tx("1 file changed since the AI review: its notes may be out of date.")
                  : tx`${changed.length} files changed since the AI review: their notes may be out of date.`}
              </span>
              <button
                type="button"
                className={styles.mcpOn}
                onClick={() => void updateNotes(changed.map((f) => f.path))}
              >
                {tx("Update Notes")}
              </button>
            </div>
          )}
          {reviewing ? (
            <JobProgress kind="review" label={tx("Reviewing the changes")} progress={annotated} />
          ) : (
            !plan &&
            status === "ready" && (
              <div className={styles.askRow}>
                <span className={styles.askGroup}>
                  <button
                    type="button"
                    className={styles.askAi}
                    onClick={() => void executeAction("promenade.review.ai")}
                  >
                    <Icon name="toolwindow-agents" size={14} />
                    {tx("Review with AI")}
                  </button>
                  <IconButton icon="more-horizontal" action="promenade.review.aiWithOptions" size="small" />
                </span>
                <button
                  type="button"
                  className={styles.language}
                  onClick={() => void executeAction("promenade.review.language")}
                  data-tooltip={tx("Review Language")}
                >
                  {tx`Review in ${languageName(language)}`}
                </button>
              </div>
            )
          )}
          {plan && (
            <section className={styles.plan} aria-label={tx("AI review")}>
              <button
                type="button"
                className={styles.planOpen}
                onClick={() => void openMergeRequestPage()}
                data-tooltip={tx("Open Merge Request Page")}
              >
                <span className={styles.planHead}>
                  <Icon name="toolwindow-pull-requests" size={14} />
                  <span className={styles.planTitle}>{tx("AI review")}</span>
                </span>
                {plan.summary && <span className={styles.planSummary}>{plan.summary}</span>}
                <span className={styles.planMeta}>
                  {plan.risks.length > 0 && (
                    <span className={styles.pageCount} data-kind="risk">
                      {plan.risks.length === 1 ? tx("1 risk") : tx`${plan.risks.length} risks`}
                    </span>
                  )}
                  <span className={styles.planLink}>
                    {tx("Merge request page")}
                    <Icon name="chevron-right" size={12} />
                  </span>
                </span>
              </button>
              <IconButton icon="close" title="Clear AI Review" className={styles.planClear} onClick={clearPlan} />
            </section>
          )}
          {files.length > MANY_FILES && (
            <div className={styles.manyFiles} role="note">
              <span className={styles.manyFilesText}>
                <Icon name="warning" size={14} />
                <span>{tx`${files.length} files changed: is ${target ?? ""} the right target branch?`}</span>
              </span>
              <button type="button" className={styles.mcpOn} onClick={() => void chooseTarget()}>
                {tx("Choose Target Branch…")}
              </button>
            </div>
          )}
          {status === "loading" && !files.length ? (
            <SkeletonRows />
          ) : (
            <ul className={styles.list} aria-label={tx("Changed files")}>
              {groups.code.slice(0, shownRows).map(row)}
            </ul>
          )}
          {groups.code.length > shownRows && (
            <button type="button" className={styles.fold} onClick={() => setShownRows((n) => n + ROWS_STEP)}>
              <Icon name="chevron-down" size={14} />
              {tx`Show ${Math.min(ROWS_STEP, groups.code.length - shownRows)} more (${groups.code.length - shownRows} left)`}
            </button>
          )}
          {trivial.length > 0 && (
            <>
              <button
                type="button"
                className={styles.fold}
                aria-expanded={showTrivial}
                onClick={() => setShowTrivial((v) => !v)}
              >
                <Icon name={showTrivial ? "chevron-down" : "chevron-right"} size={14} />
                {tx`Trivial changes (${trivial.length})`}
              </button>
              {showTrivial && (
                <ul className={styles.list} aria-label={tx("Trivial changes")}>
                  {trivial.slice(0, shownRows).map(row)}
                </ul>
              )}
            </>
          )}
          {groups.tests.length > 0 && (
            <>
              <div className={styles.group}>{tx`Tests (${groups.tests.length})`}</div>
              <ul className={styles.list} aria-label={tx("Tests")}>
                {groups.tests.slice(0, shownRows).map(row)}
              </ul>
            </>
          )}
          {skipped.length > 0 && (
            <>
              <div className={styles.skippedHead}>
                <button
                  type="button"
                  className={styles.fold}
                  aria-expanded={showSkipped}
                  onClick={() => setShowSkipped((v) => !v)}
                  data-tooltip={tx(
                    "Lockfiles, generated code and build output: left out of the line counts and of the AI review",
                  )}
                >
                  <Icon name={showSkipped ? "chevron-down" : "chevron-right"} size={14} />
                  {tx`Not reviewed (${skipped.length})`}
                </button>
                <IconButton icon="filter" action="promenade.review.skipped" />
              </div>
              {showSkipped && (
                <ul className={styles.list} aria-label={tx("Not reviewed")}>
                  {skipped.slice(0, shownRows).map((file) => (
                    <li key={file.rel} className={styles.skippedRow}>
                      <button
                        type="button"
                        className={styles.skippedName}
                        disabled={file.kind === "deleted"}
                        onClick={() => openReviewFile(file)}
                        data-tooltip={file.rel}
                      >
                        <Icon name={fileIconName(file.rel.split("/").pop() ?? file.rel, file.path)} size={14} />
                        <span>{file.rel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {commenting && <JobProgress kind="comments" label={tx("Addressing the comments")} />}
      {unsent.length > 0 && (
        <div className={styles.sendBar}>
          <span className={styles.sendLabel}>
            {unsent.length === 1 ? tx("1 comment not sent") : tx`${unsent.length} comments not sent`}
          </span>
          <Button variant="primary" disabled={sending} onClick={() => void sendDrafts()}>
            {tx("Send to Agent")}
          </Button>
        </div>
      )}
    </div>
  );
}
