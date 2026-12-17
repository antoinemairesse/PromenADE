/**
 * The progress of what PromenADE asked an agent, shown where the user is: a pulsing mark, what
 * the session is doing now and for how long, and a bar of how far it got when the feature can
 * tell (the files the AI review annotated); when it needs an answer, a way to give it. The job
 * ends when the session's turn does (session.ts).
 */
import { useEffect, useState } from "react";
import { openTask, useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { activityOf, useJobs, type JobKind } from "./session";
import styles from "./JobProgress.module.css";

/** `12s`, `3m 05s`. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

/** How far a job got, as its feature counts it. */
export interface JobCount {
  done: number;
  total: number;
  /** E.g. "3/9 files annotated". */
  label: string;
}

export function JobProgress({ kind, label, progress }: { kind: JobKind; label: string; progress?: JobCount | null }) {
  const job = useJobs((s) => s.jobs[kind]);
  const task = useAgents((s) => (job ? s.tasks.get(job.task) : undefined));
  const activity = useAgents((s) => (job ? activityOf(s.entries.get(job.task)) : null));
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!job) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [job]);

  if (!job || !task) return null;
  const waiting = task.status === "needsInput";
  const counted = !!progress && progress.total > 0;
  const ratio = counted ? Math.min(1, progress.done / progress.total) : 0;
  return (
    <div className={styles.job} data-waiting={waiting || undefined} data-job={kind}>
      <span
        className={styles.mark}
        role="status"
        aria-label={waiting ? tx("Waiting for your answer") : tx("Working")}
      />
      <div className={styles.text}>
        <div className={styles.label}>{waiting ? tx`${task.title} needs your answer` : label}</div>
        <div className={styles.activity}>
          {!waiting && activity ? `${activity} · ` : ""}
          {elapsed(now - job.startedMs)}
        </div>
      </div>
      <button type="button" className={styles.open} onClick={() => openTask(task.id)}>
        {waiting ? tx("Answer") : tx("Show")}
      </button>
      {!waiting && (
        <div className={styles.meter}>
          <div
            className={styles.bar}
            role="progressbar"
            aria-label={counted ? progress.label : label}
            aria-valuemin={0}
            aria-valuemax={counted ? progress.total : undefined}
            aria-valuenow={counted ? progress.done : undefined}
            data-indeterminate={!counted || undefined}
          >
            <span className={styles.fill} style={counted ? { width: `${Math.max(ratio * 100, 4)}%` } : undefined} />
          </div>
          {counted && <span className={styles.count}>{progress.label}</span>}
        </div>
      )}
    </div>
  );
}
