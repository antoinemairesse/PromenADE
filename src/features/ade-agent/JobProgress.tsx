/**
 * The progress of what PromenADE asked an agent, shown where the user is: a spinner, what the
 * session is doing now and for how long; when it needs an answer, a way to give it. The job
 * ends when the session's turn does (session.ts).
 */
import { useEffect, useState } from "react";
import { openTask, useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { Spinner } from "@/ui";
import { activityOf, useJobs, type JobKind } from "./session";
import styles from "./JobProgress.module.css";

/** `12s`, `3m 05s`. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export function JobProgress({ kind, label }: { kind: JobKind; label: string }) {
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
  return (
    <div className={styles.job} data-waiting={waiting || undefined} data-job={kind}>
      {waiting ? <span className={styles.dot} /> : <Spinner size={14} />}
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
    </div>
  );
}
