/**
 * The GitLab window: the project's open merge requests and issues; a click opens one in an
 * editor tab (ItemPage). Talks to the instance through glab.
 */
import { useEffect, useState } from "react";
import { tx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { openItemPage } from "./itemTab";
import { reference, type GLKind, type GLMergeRequest } from "./model";
import { refreshGitLab, showKind, useGitLab, type GLItem } from "./store";
import styles from "./GitLabView.module.css";

/** "3h ago" from an ISO date. */
export function since(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const m = Math.floor(Math.max(0, now - t) / 60_000);
  if (m < 1) return tx("now");
  if (m < 60) return tx`${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return tx`${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return tx`${d}d ago`;
  const w = Math.floor(d / 7);
  return tx`${w}w ago`;
}

/** The time, refreshed every 30 s for the "3h ago" labels. */
function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

const isMr = (kind: GLKind, _item: GLItem): _item is GLMergeRequest => kind === "mr";

/** What is worth checking again without the user asking. */
const STALE = new Set(["idle", "noRemote", "noGlab"]);

export function GitLabView() {
  useEffect(() => {
    // Checked again each time the window shows and when the IDE gets the focus back: the
    // repository may not be open yet at startup, and a remote or glab may be added meanwhile.
    const check = () => {
      if (STALE.has(useGitLab.getState().status)) void refreshGitLab();
    };
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  return (
    <div className={styles.view}>
      <Lists />
    </div>
  );
}

function Lists() {
  const { status, error, project, kind, items } = useGitLab();
  const now = useNow();
  const list = items[kind];
  return (
    <>
      <div className={styles.top}>
        <div className={styles.switch} role="tablist">
          {(["mr", "issue"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={styles.switchItem}
              onClick={() => showKind(k)}
            >
              {k === "mr" ? tx("Merge requests") : tx("Issues")}
              {status === "ready" && <span className={styles.count}>{items[k].length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.projectLine}>
        <span className={styles.project}>{project ? `${project.host}/${project.path}` : ""}</span>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={tx("Refresh")}
          data-tooltip={tx("Refresh")}
          onClick={() => void refreshGitLab()}
        >
          <Icon name="refresh" size={15} />
        </button>
      </div>
      {status === "loading" && <p className={styles.note}>{tx("Loading…")}</p>}
      {status === "noRemote" && <p className={styles.note}>{tx("This project has no GitLab remote.")}</p>}
      {status === "noGlab" && <SetUp host={project?.host ?? "gitlab.example.com"} />}
      {status === "error" && (
        <div className={styles.note}>
          <p className={styles.error}>{error}</p>
          <p>{tx`Sign in with glab auth login --hostname ${project?.host ?? ""}, then refresh.`}</p>
        </div>
      )}
      {status === "ready" &&
        (list.length === 0 ? (
          <p className={styles.note}>{kind === "mr" ? tx("No open merge request") : tx("No open issue")}</p>
        ) : (
          <ul className={styles.list}>
            {list.map((item) => (
              <li key={item.iid}>
                <button
                  type="button"
                  className={styles.row}
                  onClick={() => void openItemPage(kind, item.iid, item.title)}
                >
                  <Icon name={kind === "mr" ? "github-pr-open" : "issue-open"} size={16} />
                  <span className={styles.rowText}>
                    <span className={styles.title}>{item.title}</span>
                    <span className={styles.meta}>
                      {reference(kind, item.iid)} · {item.author.name} · {since(item.updated_at, now)}
                      {isMr(kind, item) && item.draft ? ` · ${tx("Draft")}` : ""}
                    </span>
                  </span>
                  {item.user_notes_count > 0 && (
                    <span className={styles.notes}>
                      <Icon name="review-comment" size={14} />
                      {item.user_notes_count}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}

function SetUp({ host }: { host: string }) {
  return (
    <div className={styles.note}>
      <p>{tx("PromenADE talks to GitLab through glab, the GitLab CLI. Install it, then sign in:")}</p>
      <code className={styles.command}>{`glab auth login --hostname ${host}`}</code>
    </div>
  );
}
