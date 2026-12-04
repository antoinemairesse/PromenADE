/**
 * Status bar widget: Claude's tightest usage limit ("Claude 5h 42%"); its popover shows every
 * window with when it resets, and the open Claude sessions, each one click away.
 */
import { useEffect, useRef, useState } from "react";
import { limitParts } from "@/features/agents/composerModel";
import { statusLabel } from "@/features/agents/model";
import { openTask, useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { Popup } from "@/ui";
import { CLAUDE, claudeSessions, level, savedLimits, saveLimits, shownLimits, tightest } from "./model";
import styles from "./UsageStatus.module.css";

/** Claude's last reported limits: the live ones, else those saved from an earlier run. */
function useClaudeLimits() {
  const live = useAgents((s) => s.limits.get(CLAUDE));
  const [saved] = useState(savedLimits);
  useEffect(() => {
    if (live?.length) saveLimits(live);
  }, [live]);
  return live?.length ? live : saved;
}

/** Re-renders every minute, so the reset times count down. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function UsageStatus() {
  const now = useNow();
  const limits = shownLimits(useClaudeLimits(), now);
  const tasks = useAgents((s) => s.tasks);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const sessions = claudeSessions(tasks.values());
  const count = sessions.length;
  if (!limits.length && !sessions.length) return null;
  const top = tightest(limits);
  const topParts = top && limitParts(top, now);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={styles.item}
        data-level={topParts ? level(topParts.percent) : undefined}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        data-tooltip={topParts?.detail ?? tx("Claude sessions")}
      >
        <span className={styles.claude}>Claude</span>
        {topParts ? `${topParts.windowShort} ${topParts.percent}%` : sessions.length}
      </button>
      <Popup
        open={open}
        anchor={anchor}
        placement="top-end"
        onClose={() => setOpen(false)}
        aria-label={tx("Claude Usage")}
      >
        <div className={styles.popover}>
          <div className={styles.heading}>{tx("Claude Usage")}</div>
          {limits.length ? (
            limits.map((l) => {
              const p = limitParts(l, now);
              return (
                <div key={l.window} className={styles.limit} data-level={level(p.percent)}>
                  <div className={styles.limitText}>
                    <span>{p.name}</span>
                    <span className={styles.muted}>
                      {p.resetIn ? tx`${p.percent}% · resets in ${p.resetIn}` : tx`${p.percent}%`}
                    </span>
                  </div>
                  <div className={styles.bar}>
                    <div className={styles.fill} style={{ width: `${p.percent}%` }} />
                  </div>
                </div>
              );
            })
          ) : (
            <div className={styles.muted}>{tx("Claude reports its usage once a session has answered.")}</div>
          )}
          <div className={styles.heading}>{tx`Sessions (${count})`}</div>
          {sessions.length ? (
            <ul className={styles.sessions}>
              {sessions.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className={styles.session}
                    onClick={() => {
                      setOpen(false);
                      openTask(t.id);
                    }}
                  >
                    <span className={styles.dot} data-status={t.status} />
                    <span className={styles.title}>{t.title}</span>
                    <span className={styles.muted}>{tx(statusLabel(t.status))}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.muted}>{tx("No Claude session open")}</div>
          )}
        </div>
      </Popup>
    </>
  );
}
