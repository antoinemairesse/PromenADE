/**
 * The merge request page (see `mergeRequest.ts`): the agent's review as a whole, read like a
 * merge request's description, then its risks and the review order with each file's mark.
 */
import { Markdown } from "@/features/agents/Markdown";
import { tx } from "@/platform/i18n";
import { Icon, fileIconName } from "@/ui";
import { useAnnotations, annotationsOf } from "./annotations";
import { unexplained } from "./blocks";
import { openAt } from "./mergeRequest";
import { groupFiles, scoreLevel, usePlan, type PlannedFile, type PlanPoint, type Risk } from "./plan";
import { openReviewFile } from "./ReviewView";
import { useLineStats } from "./stats";
import { useReview } from "./store";
import styles from "./MergeRequestPage.module.css";

const RISK_LABEL: Record<Risk, () => string> = {
  high: () => tx("High risk"),
  medium: () => tx("Medium risk"),
  low: () => tx("Low risk"),
  trivial: () => tx("Trivial"),
};

const filesLabel = (count: number) => tx`${count} files`;

function Place({ point, rel }: { point: PlanPoint; rel: (path: string) => string }) {
  if (!point.path) return null;
  return (
    <button type="button" className={styles.place} onClick={() => void openAt(point.path!, point.line)}>
      <Icon name={fileIconName(rel(point.path), point.path)} size={14} />
      {rel(point.path)}
      {point.line ? `:${point.line}` : ""}
    </button>
  );
}

function Points({
  title,
  icon,
  kind,
  points,
  rel,
}: {
  title: string;
  icon: string;
  kind: "risk";
  points: readonly PlanPoint[];
  rel: (path: string) => string;
}) {
  if (!points.length) return null;
  return (
    <section className={styles.section} aria-label={title}>
      <h2 className={styles.h2}>
        {title}
        <span className={styles.count}>{points.length}</span>
      </h2>
      <ul className={styles.points}>
        {points.map((p) => (
          <li key={`${p.path ?? ""}:${p.line ?? ""}:${p.text}`} className={styles.point} data-kind={kind}>
            <Icon name={icon} size={16} />
            <div className={styles.pointBody}>
              <p>{p.text}</p>
              <Place point={p} rel={rel} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OrderRow({ p }: { p: PlannedFile }) {
  const stats = useLineStats((s) => s.stats[p.file.path]);
  const items = useAnnotations((s) => s.items);
  const notes = annotationsOf(p.file.path, items);
  const blocks = stats?.blocks ?? [];
  const left = unexplained(blocks, notes).length;
  const slash = p.file.rel.lastIndexOf("/");
  return (
    <li>
      <button type="button" className={styles.file} onClick={() => openReviewFile(p.file)}>
        <span className={styles.step}>{p.step ?? "·"}</span>
        <span className={styles.fileMain}>
          <span className={styles.fileName}>
            <Icon name={fileIconName(p.file.rel.slice(slash + 1), p.file.path)} size={16} />
            {p.file.rel}
            {p.entry && p.entry.risk !== "trivial" && (
              <span className={styles.risk} data-risk={p.entry.risk}>
                {RISK_LABEL[p.entry.risk]()}
              </span>
            )}
            {p.entry?.score !== undefined && (
              <span
                className={styles.score}
                data-level={scoreLevel(p.entry.score)}
                aria-label={tx`Quality ${p.entry.score}/10`}
                data-tooltip={tx("Quality of the change, as the AI reviewer marked it")}
              >
                {p.entry.score}/10
              </span>
            )}
          </span>
          {p.entry && <span className={styles.fileSummary}>{p.entry.summary}</span>}
          {p.entry?.focus && <span className={styles.focus}>{tx`Check: ${p.entry.focus}`}</span>}
        </span>
        {blocks.length > 0 && (
          <span
            className={styles.explained}
            data-done={left === 0 || undefined}
            data-tooltip={tx("Blocks of changes explained between the lines")}
          >
            {tx`${blocks.length - left}/${blocks.length} explained`}
          </span>
        )}
      </button>
    </li>
  );
}

export function MergeRequestPage() {
  const plan = usePlan((s) => s.plan);
  const { files, target, root } = useReview();
  const stats = useLineStats((s) => s.stats);
  const rel = (path: string) => files.find((f) => f.path === path)?.rel ?? (root ? path.slice(root.length + 1) : path);
  const groups = groupFiles(files, plan);
  const added = Object.values(stats).reduce((n, s) => n + s.added, 0);
  const removed = Object.values(stats).reduce((n, s) => n + s.removed, 0);

  return (
    <div className={styles.page}>
      <article className={styles.content}>
        <header className={styles.header}>
          <span className={styles.kicker}>
            <Icon name="toolwindow-pull-requests" size={14} />
            {tx("Merge request")}
            {target && <span className={styles.target}>{tx`into ${target}`}</span>}
          </span>
          <h1 className={styles.title}>{plan?.summary ?? tx("No AI review yet")}</h1>
          <span className={styles.meta}>
            {filesLabel(files.length)}
            {added > 0 && <span className={styles.added}>+{added}</span>}
            {removed > 0 && <span className={styles.removed}>−{removed}</span>}
          </span>
        </header>
        {!plan && <p className={styles.empty}>{tx("Run Review with AI: the agent's review shows up here.")}</p>}
        {plan?.overview && (
          <section className={styles.overview}>
            <Markdown text={plan.overview} cwd={root ?? ""} />
          </section>
        )}
        {plan && <Points title={tx("Risks")} icon="warning" kind="risk" points={plan.risks} rel={rel} />}
        {files.length > 0 && (
          <section className={styles.section} aria-label={tx("Review order")}>
            <h2 className={styles.h2}>{plan ? tx("Review order") : tx("Changed files")}</h2>
            <ol className={styles.files}>
              {groups.code.map((p) => (
                <OrderRow key={p.file.rel} p={p} />
              ))}
            </ol>
            {groups.trivial.length > 0 && (
              <>
                <h3 className={styles.h3}>{tx`Trivial changes (${groups.trivial.length})`}</h3>
                <ol className={styles.files}>
                  {groups.trivial.map((p) => (
                    <OrderRow key={p.file.rel} p={p} />
                  ))}
                </ol>
              </>
            )}
            {groups.tests.length > 0 && (
              <>
                <h3 className={styles.h3}>{tx`Tests (${groups.tests.length})`}</h3>
                <ol className={styles.files}>
                  {groups.tests.map((p) => (
                    <OrderRow key={p.file.rel} p={p} />
                  ))}
                </ol>
              </>
            )}
          </section>
        )}
      </article>
    </div>
  );
}
