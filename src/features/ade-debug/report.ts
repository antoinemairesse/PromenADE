/**
 * The debug report: what debug mode recorded, as Markdown to paste in a message or an issue.
 * It names commands, branches and counts, never file contents or command arguments.
 */
import type { DebugState, MemorySample } from "./recorder";

const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
const time = (at: number) => new Date(at).toISOString().slice(11, 19);
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export interface ReportContext {
  version: string | null;
  userAgent: string;
  platform: string;
  /** What PromenADE shows now: the review's size, GitLab's lists… */
  facts: Array<[string, string]>;
}

function memorySection(memory: readonly MemorySample[]): string[] {
  if (!memory.length) return ["No memory sample yet."];
  const last = memory[memory.length - 1]!;
  const peak = memory.reduce((m, s) => (s.total > m.total ? s : m), memory[0]!);
  const first = memory[0]!;
  const lines = [
    `Total now ${mb(last.total)}, at the start ${mb(first.total)}, at most ${mb(peak.total)} (${time(peak.at)}).`,
    `DOM nodes now ${last.domNodes} (start ${first.domNodes}).${last.jsHeap != null ? ` JS heap ${mb(last.jsHeap)}.` : ""}`,
    "",
    "| Process group | Now | At the peak |",
    "| --- | ---: | ---: |",
  ];
  for (const g of last.groups) {
    const atPeak = peak.groups.find((p) => p.label === g.label)?.bytes;
    lines.push(`| ${cell(g.label)} | ${mb(g.bytes)} | ${atPeak != null ? mb(atPeak) : "–"} |`);
  }
  // A coarse timeline: one sample a minute.
  const timeline = memory.filter((_, i) => i % 6 === 0 || i === memory.length - 1);
  if (timeline.length > 2) {
    lines.push("", "Timeline (total, DOM nodes):", "");
    lines.push(timeline.map((s) => `${time(s.at)} ${mb(s.total)} / ${s.domNodes}`).join(" · "));
  }
  return lines;
}

export function debugReport(s: DebugState, ctx: ReportContext): string {
  const minutes = s.startedAt ? Math.max(1, Math.round((Date.now() - s.startedAt) / 60000)) : 0;
  const commands = Object.entries(s.commands);
  const calls = commands.reduce((n, [, c]) => n + c.count, 0);
  const out: string[] = [
    "# PromenADE debug report",
    "",
    `- Version: ${ctx.version ?? "unknown"} · ${ctx.platform}`,
    `- Web view: ${ctx.userAgent}`,
    `- Recorded for ${minutes} min from ${s.startedAt ? new Date(s.startedAt).toISOString() : "–"}`,
    `- Backend calls: ${calls}, at most ${s.maxRunning} at the same time`,
    `- Freezes over 250 ms: ${s.freezes.length}${s.freezes.length ? `, longest ${Math.max(...s.freezes.map((f) => f.ms))} ms` : ""}`,
    `- Errors: ${s.errors.length}`,
    ...ctx.facts.map(([k, v]) => `- ${k}: ${v}`),
    "",
    "## Memory",
    "",
    ...memorySection(s.memory),
    "",
    "## Freezes (the window stopped responding)",
    "",
  ];
  if (!s.freezes.length) out.push("None.");
  for (const f of [...s.freezes].sort((a, b) => b.ms - a.ms).slice(0, 20)) {
    out.push(`- ${time(f.at)} **${f.ms} ms**${f.running.length ? ` · running: ${f.running.join(", ")}` : ""}`);
    if (f.recent.length) out.push(`  - before: ${f.recent.join(" → ")}`);
  }
  out.push("", "## Slowest commands", "", "| Command | Calls | Total | Mean | Max | Errors | Largest answer |");
  out.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [name, c] of commands.sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 30)) {
    out.push(
      `| ${name} | ${c.count} | ${Math.round(c.totalMs)} ms | ${Math.round(c.totalMs / c.count)} ms | ${c.maxMs} ms | ${c.errors} | ${c.maxChars ? `${c.maxChars} chars` : "–"} |`,
    );
  }
  out.push("", "## Slow calls (over 300 ms), most recent last", "");
  if (!s.slow.length) out.push("None.");
  for (const c of s.slow.slice(-60))
    out.push(
      `- ${time(c.at)} ${c.command} ${c.ms} ms · ${c.concurrent} running${c.chars != null ? ` · ${c.chars} chars` : ""}${c.error ? ` · error: ${c.error}` : ""}`,
    );
  out.push("", "## PromenADE steps, most recent last", "");
  if (!s.events.length) out.push("None.");
  for (const e of s.events.slice(-120))
    out.push(`- ${time(e.at)} [${e.source}] ${e.message}${e.ms != null ? ` (${e.ms} ms)` : ""}`);
  out.push("", "## Errors, most recent last", "");
  if (!s.errors.length) out.push("None.");
  for (const e of s.errors.slice(-40)) out.push("```", `${time(e.at)} ${e.message}`, "```");
  return out.join("\n") + "\n";
}
