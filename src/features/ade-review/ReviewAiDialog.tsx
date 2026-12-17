/**
 * "Review with AI…": the AI review launched by hand. The user picks the session that reviews
 * (the one working on the changes by default, another open one or a new one), tells the reviewer
 * what it should know (the ticket, what to focus on), and the language and style of the notes.
 */
import { useState } from "react";
import { NEW_SESSION, openSessions } from "@/features/ade-agent/session";
import { useTx } from "@/platform/i18n";
import { Dialog, Select, type SelectOption } from "@/ui";
import {
  NOTE_STYLES,
  NOTE_STYLE_INFO,
  REVIEW_LANGUAGES,
  closeReviewDialog,
  reviewWithAi,
  setNoteStyle,
  setReviewLanguage,
  useNoteStyle,
  useReviewDialog,
  useReviewLanguage,
  workingSession,
  type NoteStyle,
} from "./aiReview";
import { useReview } from "./store";
import styles from "./ReviewAiDialog.module.css";

export function ReviewAiDialog() {
  const open = useReviewDialog((s) => s.open);
  if (!open) return null;
  return <ReviewAiDialogBody />;
}

function ReviewAiDialogBody() {
  const tx = useTx();
  const files = useReview((s) => s.files);
  const language = useReviewLanguage((s) => s.language);
  const style = useNoteStyle((s) => s.style);
  // Read once: the list does not move under the user while the dialog is open.
  const [sessions] = useState(openSessions);
  const [working] = useState(() => workingSession(files));
  const [session, setSession] = useState<string>(working?.id ?? NEW_SESSION);
  const [context, setContext] = useState("");
  const [sending, setSending] = useState(false);

  const sessionOptions: SelectOption[] = [
    ...(working
      ? [{ value: working.id, label: working.title, verbatim: true, detail: tx("Working on the changes") }]
      : []),
    { value: NEW_SESSION, label: tx("New Session"), detail: tx("Start an agent session in this project") },
    ...sessions
      .filter((t) => t.id !== working?.id)
      .map((t) => ({ value: t.id, label: t.title, verbatim: true, detail: t.cwd, verbatimDetail: true })),
  ];
  const languageOptions = Object.entries(REVIEW_LANGUAGES).map(([value, name]) => ({ value, label: name() }));
  const styleOptions: SelectOption<NoteStyle>[] = NOTE_STYLES.map((value) => ({
    value,
    label: NOTE_STYLE_INFO[value].name(),
    detail: NOTE_STYLE_INFO[value].detail(),
  }));

  const start = async () => {
    if (sending) return;
    setSending(true);
    const to = session === NEW_SESSION ? NEW_SESSION : sessions.find((t) => t.id === session);
    closeReviewDialog();
    if (to) await reviewWithAi({ session: to, context });
  };

  return (
    <Dialog
      open
      onClose={closeReviewDialog}
      title={tx("Review with AI")}
      width={520}
      primaryEnter
      buttons={[
        { label: "Cancel", role: "cancel" },
        { label: "Start Review", role: "default", disabled: sending || !files.length, onClick: () => void start() },
      ]}
    >
      <div className={styles.form}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="promenade-review-session">
            {tx("Session")}
          </label>
          <Select id="promenade-review-session" value={session} options={sessionOptions} onChange={setSession} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="promenade-review-context">
            {tx("Context for the reviewer")}
          </label>
          <textarea
            id="promenade-review-context"
            className={styles.context}
            value={context}
            rows={5}
            autoFocus
            onChange={(e) => setContext(e.target.value)}
            placeholder={tx("Optional: the ticket, what the change is for, what to look at closely…")}
          />
          <span className={styles.hint}>{tx("Added to the reviewer's instructions.")}</span>
        </div>
        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="promenade-review-language">
              {tx("Language")}
            </label>
            <Select
              id="promenade-review-language"
              value={language}
              options={languageOptions}
              onChange={setReviewLanguage}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="promenade-review-style">
              {tx("Note style")}
            </label>
            <Select id="promenade-review-style" value={style} options={styleOptions} onChange={setNoteStyle} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
