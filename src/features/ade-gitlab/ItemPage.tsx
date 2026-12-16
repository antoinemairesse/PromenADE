/**
 * A merge request or an issue in an editor tab, as on GitLab: its state, labels and people,
 * the description with its references as links and its images, the CI pipeline and the
 * approvals of a merge request, then the activity: threads with the code they are about,
 * replies, resolved state and award emojis, and a box for a new comment.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { highlightInto, useMarkupHtml } from "@/editor/lsp/markdown";
import { tx } from "@/platform/i18n";
import { openExternalUrl } from "@/platform/openUrl";
import { useProject } from "@/platform/project";
import { Icon } from "@/ui";
import { editorService, type EditorInput } from "@/workbench/contributions";
import { since } from "./GitLabView";
import {
  PICKER,
  ciLook,
  emojiOf,
  groupAwards,
  itemOfUrl,
  labelColors,
  linkReferences,
  scopedLabel,
  stagesOf,
  type DiffLine,
  type GLAward,
  type GLDiscussion,
  type GLItemDetails,
  type GLLabel,
  type GLThreadNote,
} from "./item";
import { openItemPage, type ItemPageData } from "./itemTab";
import {
  addComment,
  itemKey,
  loadItem,
  loadNoteAwards,
  loadUpload,
  reply,
  setApproved,
  setOpen,
  setResolved,
  toggleAward,
  useGitLabItems,
  useSnippet,
  type ItemState,
} from "./itemStore";
import { reference, type GitLabProject, type GLKind, type GLUser } from "./model";
import { refreshGitLab, useGitLab } from "./store";
import styles from "./ItemPage.module.css";

function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/**
 * True once the element has come into view (or at once where nothing can tell): what a comment
 * or a thread asks the instance for waits until it shows.
 */
function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

const openedBy = (when: string, author: string) => tx`opened ${when} by ${author}`;
const approvedBy = (names: string) => tx`Approved by ${names}`;

const STATE_LABEL: Record<string, () => string> = {
  opened: () => tx("Open"),
  merged: () => tx("Merged"),
  closed: () => tx("Closed"),
  locked: () => tx("Locked"),
};

const MERGE_STATUS: Record<string, () => string> = {
  mergeable: () => tx("Ready to merge"),
  conflict: () => tx("Has conflicts"),
  ci_must_pass: () => tx("The pipeline must succeed"),
  ci_still_running: () => tx("The pipeline is still running"),
  discussions_not_resolved: () => tx("Threads to resolve"),
  draft_status: () => tx("Draft"),
  not_approved: () => tx("Needs approval"),
  need_rebase: () => tx("Needs a rebase"),
  checking: () => tx("Checking…"),
};

export function ItemPage({ input }: { input: EditorInput }) {
  const { kind, iid } = input.data as ItemPageData;
  const project = useGitLab((s) => s.project);
  const status = useGitLab((s) => s.status);
  const state = useGitLabItems((s) => s.items[itemKey(kind, iid)]);
  useEffect(() => {
    // A tab restored at startup opens before the GitLab window found the project.
    if (!project && status === "idle") void refreshGitLab();
  }, [project, status]);
  useEffect(() => {
    if (project) void loadItem(kind, iid);
  }, [project, kind, iid]);

  if (!project || !state || (state.status === "loading" && !state.details))
    return (
      <div className={styles.center}>
        {status === "noRemote" ? tx("This project has no GitLab remote.") : tx("Loading…")}
      </div>
    );
  if (state.status === "error" && !state.details)
    return (
      <div className={styles.center}>
        <p className={styles.error}>{state.error}</p>
        <button type="button" className={styles.button} onClick={() => void loadItem(kind, iid, true)}>
          {tx("Retry")}
        </button>
      </div>
    );
  const item = state.details!;
  return (
    <div className={styles.page}>
      <Header kind={kind} item={item} state={state} />
      <div className={styles.columns}>
        <main className={styles.main}>
          <section className={styles.card}>
            <Author user={item.author} at={item.created_at} verb={tx("opened")} />
            <Markdown text={item.description ?? ""} project={project} empty={tx("No description")} />
            <Awards kind={kind} iid={iid} note={null} awards={state.awards} />
          </section>
          <h2 className={styles.h2}>{tx("Activity")}</h2>
          <Activity kind={kind} iid={iid} state={state} project={project} />
          <Composer kind={kind} iid={iid} busy={state.busy} />
          {state.actionError && <p className={styles.error}>{state.actionError}</p>}
        </main>
        <aside className={styles.side}>
          {kind === "mr" && <Pipeline state={state} />}
          {kind === "mr" && <Approvals iid={iid} state={state} />}
          {kind === "mr" && item.state === "opened" && item.detailed_merge_status && (
            <SideCard title={tx("Merge")}>
              <span className={styles.mergeStatus} data-ok={item.detailed_merge_status === "mergeable" || undefined}>
                <Icon name={item.detailed_merge_status === "mergeable" ? "success" : "warning"} size={14} />
                {MERGE_STATUS[item.detailed_merge_status]?.() ?? item.detailed_merge_status.replace(/_/g, " ")}
              </span>
            </SideCard>
          )}
          <People title={tx("Assignees")} users={item.assignees ?? []} />
          {kind === "mr" && <People title={tx("Reviewers")} users={item.reviewers ?? []} />}
          {item.milestone && (
            <SideCard title={tx("Milestone")}>
              <span>{item.milestone.title}</span>
            </SideCard>
          )}
          {state.related.length > 0 && (
            <SideCard title={kind === "mr" ? tx("Closes") : tx("Related merge requests")}>
              <ul className={styles.related}>
                {state.related.map((r) => (
                  <li key={r.iid}>
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => void openItemPage(kind === "mr" ? "issue" : "mr", r.iid, r.title)}
                    >
                      <span className={styles.ref}>{reference(kind === "mr" ? "issue" : "mr", r.iid)}</span>
                      {r.title}
                    </button>
                  </li>
                ))}
              </ul>
            </SideCard>
          )}
        </aside>
      </div>
    </div>
  );
}

function Header({ kind, item, state }: { kind: GLKind; item: GLItemDetails; state: ItemState }) {
  const labels = useGitLabItems((s) => s.labels);
  const now = useNow();
  const open = item.state === "opened";
  return (
    <header className={styles.header}>
      <div className={styles.headLine}>
        <span className={styles.state} data-state={item.state}>
          <Icon name={kind === "mr" ? "github-pr-open" : open ? "issue-open" : "issue-closed"} size={14} />
          {STATE_LABEL[item.state]?.() ?? item.state}
        </span>
        {item.draft && <span className={styles.draft}>{tx("Draft")}</span>}
        <span className={styles.meta}>
          {reference(kind, item.iid)} · {openedBy(since(item.created_at, now), item.author.name)}
        </span>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.iconButton}
          aria-label={tx("Refresh")}
          data-tooltip={tx("Refresh")}
          onClick={() => void loadItem(kind, item.iid, true)}
        >
          <Icon name="refresh" size={16} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={tx("Open in Browser")}
          data-tooltip={tx("Open in Browser")}
          onClick={() => void openExternalUrl(item.web_url)}
        >
          <Icon name="external-link" size={16} />
        </button>
        {item.state !== "merged" && (
          <button
            type="button"
            className={styles.button}
            disabled={state.busy}
            onClick={() => void setOpen(kind, item.iid, !open)}
          >
            {open ? tx("Close") : tx("Reopen")}
          </button>
        )}
      </div>
      <h1 className={styles.title}>{item.title}</h1>
      <div className={styles.headLine}>
        {item.source_branch && (
          <span className={styles.branches}>
            <Icon name="branch" size={14} />
            <code>{item.source_branch}</code>→<code>{item.target_branch}</code>
          </span>
        )}
        {item.labels.map((name) => (
          <Label key={name} name={name} label={labels[name]} />
        ))}
      </div>
    </header>
  );
}

/** A label in its GitLab colour, its text readable on it; a scoped one (`priority::high`) in two parts. */
function Label({ name, label }: { name: string; label: GLLabel | undefined }) {
  const colors = labelColors(label);
  const scoped = scopedLabel(name);
  const tooltip = label?.description || undefined;
  if (!scoped)
    return (
      <span className={styles.label} style={colors} data-tooltip={tooltip}>
        {name}
      </span>
    );
  return (
    <span
      className={styles.scopedLabel}
      style={{ "--label": colors.background } as CSSProperties}
      data-tooltip={tooltip}
      aria-label={name}
    >
      <span className={styles.labelScope} style={colors}>
        {scoped.scope}
      </span>
      <span className={styles.labelValue}>{scoped.value}</span>
    </span>
  );
}

function SideCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.sideCard} aria-label={title}>
      <h3 className={styles.h3}>{title}</h3>
      {children}
    </section>
  );
}

function Avatar({ user, size = 20 }: { user: GLUser; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!user.avatar_url || broken)
    return (
      <span className={styles.avatar} style={{ width: size, height: size }} aria-hidden>
        {user.name.slice(0, 1).toUpperCase()}
      </span>
    );
  return (
    <img
      className={styles.avatar}
      src={user.avatar_url}
      alt=""
      width={size}
      height={size}
      onError={() => setBroken(true)}
    />
  );
}

function People({ title, users }: { title: string; users: GLUser[] }) {
  return (
    <SideCard title={title}>
      {users.length === 0 ? (
        <span className={styles.muted}>{tx("None")}</span>
      ) : (
        <ul className={styles.people}>
          {users.map((u) => (
            <li key={u.username}>
              <Avatar user={u} />
              {u.name}
            </li>
          ))}
        </ul>
      )}
    </SideCard>
  );
}

function Pipeline({ state }: { state: ItemState }) {
  const pipeline = state.details?.head_pipeline;
  if (!pipeline)
    return (
      <SideCard title={tx("Pipeline")}>
        <span className={styles.muted}>{tx("No pipeline")}</span>
      </SideCard>
    );
  const look = ciLook(pipeline.status);
  return (
    <SideCard title={tx("Pipeline")}>
      <button
        type="button"
        className={styles.ci}
        data-tone={look.tone}
        onClick={() => void openExternalUrl(pipeline.web_url)}
      >
        <Icon name={look.icon} size={16} />
        <span className={styles.ciStatus}>{pipeline.status}</span>
        <span className={styles.muted}>#{pipeline.id}</span>
      </button>
      {stagesOf(state.jobs).map(({ stage, jobs }) => (
        <div key={stage} className={styles.stage}>
          <span className={styles.stageName}>{stage}</span>
          {jobs.map((job) => {
            const l = ciLook(job.status);
            return (
              <button
                key={job.id}
                type="button"
                className={styles.job}
                data-tone={l.tone}
                data-tooltip={`${job.name}: ${job.status}${job.duration ? ` (${Math.round(job.duration)} s)` : ""}`}
                onClick={() => void openExternalUrl(job.web_url)}
              >
                <Icon name={l.icon} size={14} />
                <span className={styles.jobName}>{job.name}</span>
                {job.allow_failure && job.status === "failed" && (
                  <span className={styles.muted}>{tx("allowed to fail")}</span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </SideCard>
  );
}

function Approvals({ iid, state }: { iid: number; state: ItemState }) {
  const a = state.approvals;
  if (!a) return null;
  const by = a.approved_by.map((x) => x.user);
  return (
    <SideCard title={tx("Approvals")}>
      <span className={styles.approval} data-ok={a.approved && by.length > 0 ? true : undefined}>
        <Icon name={by.length ? "green-checkmark" : "ci-pending"} size={16} />
        {by.length
          ? approvedBy(by.map((u) => u.name).join(", "))
          : a.approvals_required
            ? tx`${a.approvals_left} approval(s) needed`
            : tx("Not approved yet (optional)")}
      </span>
      {(a.user_can_approve || a.user_has_approved) && state.details?.state === "opened" && (
        <button
          type="button"
          className={a.user_has_approved ? styles.button : styles.primary}
          disabled={state.busy}
          onClick={() => void setApproved(iid, !a.user_has_approved)}
        >
          {a.user_has_approved ? tx("Revoke Approval") : tx("Approve")}
        </button>
      )}
    </SideCard>
  );
}

function Author({ user, at, verb }: { user: GLUser; at: string; verb?: string }) {
  const now = useNow();
  return (
    <div className={styles.author}>
      <Avatar user={user} />
      <span className={styles.name}>{user.name}</span>
      <span className={styles.muted}>
        @{user.username} {verb ? `· ${verb} ` : "· "}
        {since(at, now)}
      </span>
    </div>
  );
}

const MEDIA = "picture, audio, video, source, track, iframe, object, embed, link";

/**
 * Keeps the images uploaded to the project, loaded through glab (`data-upload`), and makes the
 * others links: shown inline they would be fetched from anywhere as soon as the page opens.
 */
function onlyUploads(html: string): string {
  if (!html.includes("<img") && !/<(?:picture|audio|video|iframe|object|embed|link)\b/.test(html)) return html;
  const t = document.createElement("template");
  t.innerHTML = html;
  for (const el of t.content.querySelectorAll(MEDIA)) el.remove();
  for (const img of t.content.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    img.removeAttribute("srcset");
    if (src.startsWith("/uploads/")) {
      img.removeAttribute("src");
      img.dataset.upload = src;
    } else if (!src.startsWith("data:image/")) {
      const a = document.createElement("a");
      a.href = src;
      a.textContent = img.alt || src;
      img.replaceWith(a);
    }
  }
  return t.innerHTML;
}

/** GitLab Markdown: references as links that open in tabs, images loaded through glab. */
function Markdown({ text, project, empty }: { text: string; project: GitLabProject; empty?: string }) {
  // Not passive, for the images, which `onlyUploads` then limits to the project's own uploads.
  const raw = useMarkupHtml({ kind: "markdown", value: linkReferences(text, project) }, false);
  const html = useMemo(() => onlyUploads(raw), [raw]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (root) dressCode(root);
    for (const img of root?.querySelectorAll<HTMLImageElement>("img[data-upload]") ?? []) {
      if (img.src) continue;
      const upload = img.dataset.upload!;
      void loadUpload(upload).then((url) => {
        if (url) img.src = url;
        else img.alt = `${img.alt || upload} (${tx("image unavailable")})`;
      });
    }
  }, [html]);
  if (!text.trim()) return empty ? <p className={styles.muted}>{empty}</p> : null;
  return (
    <div
      ref={ref}
      className={styles.markdown}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a) return;
        e.preventDefault();
        const href = a.getAttribute("href") ?? "";
        const item = itemOfUrl(project, href);
        if (item) void openItemPage(item.kind, item.iid, a.textContent ?? "");
        else if (/^https?:/i.test(href)) void openExternalUrl(href);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Code blocks over this size stay plain: highlighting them would hold the page up. */
const HIGHLIGHT_MAX = 20_000;

/**
 * The code blocks of a comment: highlighted in the theme's syntax colours, and GitLab's
 * suggestions (```suggestion:-0+0) shown as the lines they would put in.
 */
function dressCode(root: HTMLElement) {
  for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
    if (code.dataset.dressed !== undefined) continue;
    code.dataset.dressed = "";
    const pre = code.parentElement!;
    const lang = [...code.classList].find((c) => c.startsWith("language-"))?.slice("language-".length) ?? null;
    if (lang?.startsWith("suggestion")) {
      const box = document.createElement("div");
      box.className = styles.suggestion!;
      const head = document.createElement("div");
      head.className = styles.suggestionHead!;
      head.textContent = tx("Suggested change");
      pre.replaceWith(box);
      box.append(head, pre);
      continue;
    }
    const text = (code.textContent ?? "").replace(/\n+$/, "");
    if (lang && text.length <= HIGHLIGHT_MAX) void highlightInto(code, text, lang).catch(() => {});
  }
}

function Awards({ kind, iid, note, awards }: { kind: GLKind; iid: number; note: number | null; awards: GLAward[] }) {
  const me = useGitLabItems((s) => s.me?.username ?? null);
  const busy = useGitLabItems((s) => s.items[itemKey(kind, iid)]?.busy ?? false);
  const [picking, setPicking] = useState(false);
  return (
    <div className={styles.awards}>
      {groupAwards(awards, me).map((g) => (
        <button
          key={g.name}
          type="button"
          className={styles.award}
          aria-pressed={!!g.mine}
          disabled={busy}
          data-tooltip={g.users.map((u) => u.name).join(", ")}
          onClick={() => void toggleAward(kind, iid, note, g.name)}
        >
          <span className={styles.emoji}>{emojiOf(g.name)}</span>
          {g.users.length}
        </button>
      ))}
      <span className={styles.pickerWrap}>
        <button
          type="button"
          className={styles.addAward}
          aria-label={tx("Add Reaction")}
          data-tooltip={tx("Add Reaction")}
          aria-expanded={picking}
          onClick={() => setPicking((p) => !p)}
        >
          <Icon name="add-emoji" size={16} />
        </button>
        {picking && (
          <span className={styles.picker} role="menu" onMouseLeave={() => setPicking(false)}>
            {PICKER.map((name) => (
              <button
                key={name}
                type="button"
                role="menuitem"
                className={styles.pick}
                aria-label={name}
                onClick={() => {
                  setPicking(false);
                  void toggleAward(kind, iid, note, name);
                }}
              >
                {emojiOf(name)}
              </button>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/** The activity entries shown before "Show older entries". */
const ACTIVITY_SHOWN = 80;

function Activity({
  kind,
  iid,
  state,
  project,
}: {
  kind: GLKind;
  iid: number;
  state: ItemState;
  project: GitLabProject;
}) {
  const now = useNow();
  const [all, setAll] = useState(false);
  if (!state.discussions.length) return <p className={styles.muted}>{tx("No comment yet")}</p>;
  // A long-lived merge request has hundreds of entries: the latest show first, the rest on demand.
  const hidden = all ? 0 : Math.max(0, state.discussions.length - ACTIVITY_SHOWN);
  return (
    <ol className={styles.activity}>
      {hidden > 0 && (
        <li>
          <button type="button" className={styles.showOlder} onClick={() => setAll(true)}>
            {tx`Show ${hidden} older entries`}
          </button>
        </li>
      )}
      {state.discussions.slice(hidden).map((d) => {
        const first = d.notes[0];
        if (!first) return null;
        if (first.system)
          return (
            <li key={d.id} className={styles.system}>
              <Icon name="github-timeline" size={14} />
              <span>
                <b>{first.author.name}</b> <SystemText body={first.body} project={project} /> ·{" "}
                {since(first.created_at, now)}
              </span>
            </li>
          );
        return (
          <li key={d.id}>
            <Thread kind={kind} iid={iid} discussion={d} state={state} project={project} />
          </li>
        );
      })}
    </ol>
  );
}

/** A system note's text ("added 2 commits", "mentioned in !3"), its references as links. */
function SystemText({ body, project }: { body: string; project: GitLabProject }) {
  const first = body.split("\n")[0] ?? "";
  const html = useMarkupHtml({ kind: "markdown", value: linkReferences(first, project) });
  return (
    <span
      className={styles.systemText}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a) return;
        e.preventDefault();
        const item = itemOfUrl(project, a.getAttribute("href") ?? "");
        if (item) void openItemPage(item.kind, item.iid, a.textContent ?? "");
      }}
      dangerouslySetInnerHTML={{ __html: html.replace(/^<p>|<\/p>\s*$/g, "") }}
    />
  );
}

function Thread({
  kind,
  iid,
  discussion,
  state,
  project,
}: {
  kind: GLKind;
  iid: number;
  discussion: GLDiscussion;
  state: ItemState;
  project: GitLabProject;
}) {
  const first = discussion.notes[0]!;
  const resolvable = discussion.notes.some((n) => n.resolvable);
  const resolved = resolvable && discussion.notes.every((n) => !n.resolvable || n.resolved);
  const [open, setOpenState] = useState(!resolved);
  const [replying, setReplying] = useState(false);
  const resolver = discussion.notes.find((n) => n.resolved_by)?.resolved_by;
  return (
    <article className={styles.thread} data-resolved={resolved || undefined}>
      {first.position && <CodeContext iid={iid} note={first} />}
      {resolved && (
        <button
          type="button"
          className={styles.resolvedBar}
          aria-expanded={open}
          onClick={() => setOpenState((o) => !o)}
        >
          <Icon name="green-checkmark" size={14} />
          {resolver ? tx`Resolved by ${resolver.name}` : tx("Resolved")}
          <span className={styles.spacer} />
          <span className={styles.resolvedToggle}>
            {open ? tx("Hide thread") : tx`Show thread (${discussion.notes.length})`}
          </span>
        </button>
      )}
      {open && (
        <>
          {discussion.notes.map((n) => (
            <Note key={n.id} kind={kind} iid={iid} note={n} awards={state.noteAwards[n.id]} project={project} />
          ))}
          <div className={styles.threadActions}>
            {replying ? (
              <ReplyBox
                busy={state.busy}
                onCancel={() => setReplying(false)}
                onSend={async (text) => {
                  const sent = await reply(kind, iid, discussion.id, text);
                  if (sent) setReplying(false);
                  return sent;
                }}
              />
            ) : (
              <button type="button" className={styles.replyStub} onClick={() => setReplying(true)}>
                {tx("Reply…")}
              </button>
            )}
            {resolvable && kind === "mr" && (
              <button
                type="button"
                className={styles.button}
                disabled={state.busy}
                onClick={() => void setResolved(iid, discussion.id, !resolved)}
              >
                {resolved ? tx("Unresolve Thread") : tx("Resolve Thread")}
              </button>
            )}
          </div>
        </>
      )}
    </article>
  );
}

function Note({
  kind,
  iid,
  note,
  awards,
  project,
}: {
  kind: GLKind;
  iid: number;
  note: GLThreadNote;
  /** Undefined until asked for (once the comment shows). */
  awards: GLAward[] | undefined;
  project: GitLabProject;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const known = awards !== undefined;
  useEffect(() => {
    if (seen && !known) loadNoteAwards(kind, iid, note.id);
  }, [seen, known, kind, iid, note.id]);
  return (
    <div ref={ref} className={styles.note}>
      <Author user={note.author} at={note.created_at} />
      <Markdown text={note.body} project={project} />
      <Awards kind={kind} iid={iid} note={note.id} awards={awards ?? []} />
    </div>
  );
}

/** The file, line and code a diff thread is about; a click opens the file there. */
function CodeContext({ iid, note }: { iid: number; note: GLThreadNote }) {
  const position = note.position!;
  const ref = useRef<HTMLDivElement>(null);
  const lines = useSnippet(iid, position, useSeen(ref));
  const root = useProject((s) => s.project?.root ?? null);
  const path = position.new_path ?? position.old_path ?? "";
  const line = position.new_line ?? position.old_line;
  const open = () => {
    if (!root) return;
    void editorService().openFile(
      `${root.replace(/[\\/]$/, "")}/${path}`,
      line ? { selection: { line: line - 1, col: 0 }, scroll: "center" } : undefined,
    );
  };
  return (
    <div ref={ref} className={styles.code}>
      <button type="button" className={styles.codePath} onClick={open} data-tooltip={tx("Open in the Editor")}>
        <Icon name="file" size={14} />
        {path}
        {line ? `:${line}` : ""}
      </button>
      {lines && (
        <table className={styles.diff}>
          <tbody>
            {lines.map((l, i) => (
              <DiffRow key={`${l.old}:${l.new}`} line={l} last={i === lines.length - 1} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DiffRow({ line, last }: { line: DiffLine; last: boolean }) {
  return (
    <tr data-kind={line.kind === "+" ? "add" : line.kind === "-" ? "del" : undefined} data-target={last || undefined}>
      <td className={styles.lineNo}>{line.old ?? ""}</td>
      <td className={styles.lineNo}>{line.new ?? ""}</td>
      <td className={styles.sign}>{line.kind === " " ? "" : line.kind}</td>
      <td className={styles.lineText}>{line.text}</td>
    </tr>
  );
}

function ReplyBox({
  busy,
  onSend,
  onCancel,
  placeholder,
}: {
  busy: boolean;
  /** True once sent: the box empties. */
  onSend: (text: string) => Promise<boolean>;
  onCancel?: () => void;
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const send = async () => {
    if (await onSend(text)) setText("");
  };
  return (
    <div className={styles.replyBox}>
      <textarea
        className={styles.input}
        value={text}
        rows={3}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by a click on Reply, to type at once
        autoFocus={!!onCancel}
        placeholder={placeholder ?? tx("Write a reply… (Markdown, Ctrl+Enter to send)")}
        aria-label={placeholder ?? tx("Reply")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void send();
          } else if (e.key === "Escape" && onCancel) onCancel();
        }}
      />
      <div className={styles.replyButtons}>
        {onCancel && (
          <button type="button" className={styles.button} onClick={onCancel}>
            {tx("Cancel")}
          </button>
        )}
        <button type="button" className={styles.primary} disabled={busy || !text.trim()} onClick={() => void send()}>
          {onCancel ? tx("Reply") : tx("Comment")}
        </button>
      </div>
    </div>
  );
}

function Composer({ kind, iid, busy }: { kind: GLKind; iid: number; busy: boolean }) {
  return (
    <section className={styles.composer}>
      <ReplyBox
        busy={busy}
        placeholder={tx("Add a comment… (Markdown, Ctrl+Enter to send)")}
        onSend={(text) => addComment(kind, iid, text)}
      />
    </section>
  );
}
