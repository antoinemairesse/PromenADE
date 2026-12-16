/**
 * The debug page, in an editor tab: what debug mode records, live (memory, freezes, the slowest
 * commands, PromenADE's steps), and the report to copy and send.
 */
import { useEffect, useState } from "react";
import { writeClipboardText } from "@/platform/clipboard";
import { tx } from "@/platform/i18n";
import { Button } from "@/ui";
import { clearDebugRecords, setDebugMode, useDebug } from "./recorder";
import { buildReport } from "./context";
import styles from "./DebugPage.module.css";

const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
const time = (at: number) => new Date(at).toLocaleTimeString();

export function DebugPage() {
  const s = useDebug();
  const [copied, setCopied] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  if (!s.on)
    return (
      <div className={styles.page}>
        <h1>{tx("Debug mode is off")}</h1>
        <p>{tx("Turn it on, use the IDE as usual until the problem shows, then copy the report.")}</p>
        <Button variant="primary" onClick={() => setDebugMode(true)}>
          {tx("Turn On Debug Mode")}
        </Button>
      </div>
    );

  const last = s.memory[s.memory.length - 1];
  const commands = Object.entries(s.commands)
    .sort((a, b) => b[1].totalMs - a[1].totalMs)
    .slice(0, 15);
  const copy = async () => {
    const text = await buildReport();
    setReport(text);
    await writeClipboardText(text);
    setCopied(true);
  };

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>{tx("Debug mode")}</h1>
        <span className={styles.since}>{s.startedAt ? tx`Recording since ${time(s.startedAt)}` : ""}</span>
        <Button variant="primary" onClick={() => void copy()}>
          {copied ? tx("Copied") : tx("Copy Report")}
        </Button>
        <Button onClick={clearDebugRecords}>{tx("Start Again")}</Button>
        <Button onClick={() => setDebugMode(false)}>{tx("Turn Off")}</Button>
      </header>

      <section className={styles.cards}>
        <div className={styles.card}>
          <span className={styles.value}>{last ? mb(last.total) : "–"}</span>
          <span className={styles.label}>{tx("Memory, all processes")}</span>
        </div>
        <div className={styles.card} data-bad={s.freezes.length > 0 || undefined}>
          <span className={styles.value}>{s.freezes.length}</span>
          <span className={styles.label}>{tx("Freezes")}</span>
        </div>
        <div className={styles.card} data-bad={s.slow.length > 0 || undefined}>
          <span className={styles.value}>{s.slow.length}</span>
          <span className={styles.label}>{tx("Slow calls")}</span>
        </div>
        <div className={styles.card}>
          <span className={styles.value}>
            {s.running} / {s.maxRunning}
          </span>
          <span className={styles.label}>{tx("Calls running / at most")}</span>
        </div>
        <div className={styles.card} data-bad={s.errors.length > 0 || undefined}>
          <span className={styles.value}>{s.errors.length}</span>
          <span className={styles.label}>{tx("Errors")}</span>
        </div>
      </section>

      {last && (
        <section>
          <h2>{tx("Memory")}</h2>
          <table className={styles.table}>
            <tbody>
              {last.groups.map((g) => (
                <tr key={g.label}>
                  <td>{g.label}</td>
                  <td className={styles.num}>{mb(g.bytes)}</td>
                </tr>
              ))}
              <tr>
                <td>{tx("DOM nodes")}</td>
                <td className={styles.num}>{last.domNodes}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      <section>
        <h2>{tx("Freezes")}</h2>
        {s.freezes.length ? (
          <ul className={styles.list}>
            {s.freezes
              .slice(-15)
              .reverse()
              .map((f) => (
                <li key={f.at}>
                  <b>{f.ms} ms</b> {time(f.at)}
                  {f.running.length > 0 && <span className={styles.dim}> · {f.running.join(", ")}</span>}
                </li>
              ))}
          </ul>
        ) : (
          <p className={styles.dim}>{tx("None yet.")}</p>
        )}
      </section>

      <section>
        <h2>{tx("Slowest commands")}</h2>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{tx("Command")}</th>
              <th className={styles.num}>{tx("Calls")}</th>
              <th className={styles.num}>{tx("Total")}</th>
              <th className={styles.num}>{tx("Max")}</th>
            </tr>
          </thead>
          <tbody>
            {commands.map(([name, c]) => (
              <tr key={name}>
                <td>{name}</td>
                <td className={styles.num}>{c.count}</td>
                <td className={styles.num}>{Math.round(c.totalMs)} ms</td>
                <td className={styles.num}>{c.maxMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>{tx("PromenADE steps")}</h2>
        <ul className={styles.list}>
          {s.events
            .slice(-30)
            .reverse()
            .map((e) => (
              <li key={e.id}>
                <span className={styles.dim}>{time(e.at)}</span> [{e.source}] {e.message}
                {e.ms != null && <b> {e.ms} ms</b>}
              </li>
            ))}
        </ul>
      </section>

      {report && (
        <section>
          <h2>{tx("Last report copied")}</h2>
          <pre className={styles.report}>{report}</pre>
        </section>
      )}
    </div>
  );
}
