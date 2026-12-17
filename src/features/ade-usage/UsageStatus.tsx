/**
 * Claude's usage. In the status bar, a small donut filled to the 5-hour window and coloured by
 * how full it is, then the tightest limit ("Claude 5h 42%"); at the foot of the simple view's
 * bar, the same ring, larger. Both open a
 * popover with every window and when it resets; the status bar's also lists the open Claude
 * sessions, each one click away.
 */
import { useEffect, useRef, useState } from "react";
import { limitParts } from "@/features/agents/composerModel";
import { statusLabel } from "@/features/agents/model";
import { openTask, useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { Popup } from "@/ui";
import { CLAUDE, claudeSessions, heat, level, savedLimits, saveLimits, shownLimits, tightest } from "./model";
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

/** A ring filled to `percent` of the 5-hour window, nothing written: the popover has the rest. */
function Ring({ percent, size = 24 }: { percent: number; size?: number }) {
  // A 3px stroke (UsageStatus.module.css): a donut rather than a thin ring at the status bar's size.
  const r = (size - 3) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <svg
      className={styles.ring}
      data-heat={heat(percent)}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
      <circle className={styles.track} cx={mid} cy={mid} r={r} />
      <circle
        className={styles.arc}
        cx={mid}
        cy={mid}
        r={r}
        strokeDasharray={`${(c * Math.max(percent, 2)) / 100} ${c}`}
        transform={`rotate(-90 ${mid} ${mid})`}
      />
    </svg>
  );
}

export function UsageStatus({ variant = "text" }: { variant?: "text" | "ring" }) {
  const now = useNow();
  const limits = shownLimits(useClaudeLimits(), now);
  const tasks = useAgents((s) => s.tasks);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const sessions = claudeSessions(tasks.values());
  const count = sessions.length;
  if (!limits.length && (variant === "ring" || !sessions.length)) return null;
  const top = tightest(limits);
  const fiveHour = limits.find((l) => l.window === "five_hour");
  const topParts = top && limitParts(top, now);

  return (
    <>
      {variant === "ring" ? (
        <button
          ref={anchor}
          type="button"
          className={styles.ringButton}
          aria-expanded={open}
          aria-label={tx("Claude Usage")}
          data-tooltip={limitParts(fiveHour ?? top!, now).detail}
          data-tooltip-stripe="left"
          onClick={() => setOpen((o) => !o)}
        >
          <Ring percent={limitParts(fiveHour ?? top!, now).percent} />
        </button>
      ) : (
        <button
          ref={anchor}
          type="button"
          className={styles.item}
          data-level={topParts ? level(topParts.percent) : undefined}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-tooltip={topParts?.detail ?? tx("Claude sessions")}
        >
          {(fiveHour ?? top) && <Ring percent={limitParts(fiveHour ?? top!, now).percent} size={14} />}
          <span className={styles.claude}>Claude</span>
          {topParts ? `${topParts.windowShort} ${topParts.percent}%` : sessions.length}
        </button>
      )}
      <Popup
        open={open}
        anchor={anchor}
        placement={variant === "ring" ? "right-end" : "top-end"}
        onClose={() => setOpen(false)}
        aria-label={tx("Claude Usage")}
      >
        <div className={styles.popover}>
          <div className={styles.heading}>{tx("Claude Usage")}</div>
          {limits.length ? (
            limits.map((l) => {
              const p = limitParts(l, now);
              return (
                <div key={l.window} className={styles.limit} data-heat={heat(p.percent)}>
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
          {variant === "text" && (
            <>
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
            </>
          )}
        </div>
      </Popup>
    </>
  );
}
