/**
 * Simple review in the real editor, as GitLab's inline diff shows a change: while a review runs,
 * the lines of a reviewed file that changed since the review base are green, and the lines they
 * replaced, or that were removed, show right above as red lines (a read-only widget, not text of
 * the document). A line changed a little marks the words that changed on both. The unchanged code
 * far from the changes folds (foldUnchanged.ts). The editor stays the normal one: editing,
 * Ctrl+click and every other feature keep working.
 */
import { highlightingFor, language } from "@codemirror/language";
import { RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutterLineClass,
  gutterWidgetClass,
  type DecorationSet,
} from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";
import type { EditorDocContext } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { commands } from "@/platform/ipc";
import { changedLines, reviewDiff, type RemovedLine, type ReviewDiff, type Words } from "./diffLines";
import { foldLines, foldUnchanged, foldedOnce, unchangedRanges, unfoldAllEffect } from "./foldUnchanged";
import { baseText, reviewFileAt, useReview } from "./store";

const setDiff = StateEffect.define<ReviewDiff | null>();

/** Removed text longer than this shows without syntax colours. */
const MAX_HIGHLIGHTED = 4000;

/** Fills `row` with `text`, coloured by `tokens` (offsets in the row) and with its changed `words` marked. */
function paintRow(row: HTMLElement, text: string, tokens: readonly Token[], words: Words): void {
  const cuts = new Set([0, text.length]);
  for (const t of tokens) cuts.add(t.from).add(t.to);
  for (const [from, to] of words) cuts.add(from).add(to);
  const points = [...cuts].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b);
  for (let i = 0; i + 1 < points.length; i++) {
    const from = points[i]!;
    const to = points[i + 1]!;
    const part = text.slice(from, to);
    const token = tokens.find((t) => t.from <= from && t.to >= to);
    const word = words.some(([a, b]) => a <= from && b >= to);
    const classes = [token?.classes, word && "ade-review-removed-word"].filter(Boolean).join(" ");
    if (!classes) {
      row.append(part);
      continue;
    }
    const span = document.createElement("span");
    span.className = classes;
    span.textContent = part;
    row.append(span);
  }
  // An empty line keeps its height.
  if (!text) row.append(document.createElement("br"));
}

interface Token {
  from: number;
  to: number;
  classes: string;
}

/** Syntax colours of `rows`, per row, from the editor's language (a fragment parses well enough). */
function rowTokens(state: EditorState, rows: readonly RemovedLine[]): Token[][] {
  const out: Token[][] = rows.map(() => []);
  const lang = state.facet(language);
  const text = rows.map((r) => r.text).join("\n");
  if (!lang || text.length > MAX_HIGHLIGHTED) return out;
  const starts: number[] = [];
  let at = 0;
  for (const r of rows) {
    starts.push(at);
    at += r.text.length + 1;
  }
  try {
    highlightTree(lang.parser.parse(text), { style: (tags) => highlightingFor(state, tags) }, (from, to, classes) => {
      // A token can span rows (a block comment): split at line ends.
      for (let i = 0; i < rows.length; i++) {
        const start = starts[i]!;
        const end = start + rows[i]!.text.length;
        if (to <= start || from >= end) continue;
        out[i]!.push({ from: Math.max(from, start) - start, to: Math.min(to, end) - start, classes });
      }
    });
  } catch {
    // Colours are a nicety.
  }
  return out;
}

/** Lines removed above a line, drawn like the editor's lines on a red background. */
class RemovedRows extends WidgetType {
  constructor(readonly rows: readonly RemovedLine[]) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof RemovedRows &&
      other.rows.length === this.rows.length &&
      other.rows.every(
        (r, i) =>
          r.text === this.rows[i]!.text &&
          r.oldLine === this.rows[i]!.oldLine &&
          r.words.join() === this.rows[i]!.words.join(),
      )
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const block = document.createElement("div");
    block.className = "ade-review-removed";
    block.setAttribute("role", "group");
    block.setAttribute("aria-label", tx("Removed lines"));
    const tokens = rowTokens(view.state, this.rows);
    this.rows.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "ade-review-removed-line";
      row.dataset.oldLine = String(r.oldLine);
      paintRow(row, r.text, tokens[i]!, r.words);
      block.append(row);
    });
    return block;
  }
  override get estimatedHeight(): number {
    return this.rows.length * 18;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

const addedLine = Decoration.line({ class: "cm-openidea-lineBg ade-review-added" });
const addedWord = Decoration.mark({ class: "ade-review-added-word" });

class GutterClass extends GutterMarker {
  constructor(override readonly elementClass: string) {
    super();
  }
}
const addedGutter = new GutterClass("ade-review-added-gutter");
const removedGutter = new GutterClass("ade-review-removed-gutter");

interface Marks {
  decorations: DecorationSet;
  gutter: RangeSet<GutterMarker>;
}

const NO_MARKS: Marks = { decorations: Decoration.none, gutter: RangeSet.empty };

/** The decorations of `diff` in `state`'s document; lines past its end are ignored. */
export function reviewDecorations(state: EditorState, diff: ReviewDiff): DecorationSet {
  return reviewMarks(state, diff).decorations;
}

function reviewMarks(state: EditorState, diff: ReviewDiff): Marks {
  const count = state.doc.lines;
  const ranges: Range<Decoration>[] = [];
  const gutter: Range<GutterMarker>[] = [];
  for (const removal of diff.removed) {
    const atEnd = removal.line >= count;
    const line = state.doc.line(Math.min(removal.line, count - 1) + 1);
    const widget = new RemovedRows(removal.rows);
    ranges.push(Decoration.widget({ widget, block: true, side: atEnd ? 1 : -1 }).range(atEnd ? line.to : line.from));
  }
  for (const added of diff.added) {
    if (added.line >= count) continue;
    const line = state.doc.line(added.line + 1);
    ranges.push(addedLine.range(line.from));
    gutter.push(addedGutter.range(line.from));
    for (const [from, to] of added.words)
      if (to <= line.length && from < to) ranges.push(addedWord.range(line.from + from, line.from + to));
  }
  return { decorations: Decoration.set(ranges, true), gutter: RangeSet.of(gutter, true) };
}

const marksField = StateField.define<Marks>({
  create: () => NO_MARKS,
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setDiff)) return e.value ? reviewMarks(tr.state, e.value) : NO_MARKS;
    if (!tr.docChanged) return marks;
    return { decorations: marks.decorations.map(tr.changes), gutter: marks.gutter.map(tr.changes) };
  },
  provide: (f) => [EditorView.decorations.from(f, (m) => m.decorations), gutterLineClass.from(f, (m) => m.gutter)],
});

/** Lines kept above the first change when the editor scrolls to it. */
const SCROLL_CONTEXT = 3;

/** The editor was opened on the file, not at a place in it (a navigation, a restored position). */
const atTop = (view: EditorView) => view.state.selection.main.head === 0 && view.scrollDOM.scrollTop < 1;

const DEBOUNCE_MS = 250;

function tracker(path: string) {
  return ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let generation = 0;
    let shown = false;
    const refresh = async () => {
      const run = ++generation;
      const file = reviewFileAt(path);
      if (!file) {
        if (shown || foldedOnce(view.state)) view.dispatch({ effects: [setDiff.of(null), unfoldAllEffect(true)] });
        shown = false;
        return;
      }
      const text = view.state.doc.toString();
      const hunks = await commands.vcsDiffHunks(await baseText(file), text);
      // A newer refresh or an edit since: that one's result counts.
      if (run !== generation || view.state.doc.toString() !== text) return;
      const { doc } = view.state;
      const lineText = (n: number) => (n < doc.lines ? doc.line(n + 1).text : "");
      const diff = reviewDiff(hunks, lineText);
      const effects: StateEffect<unknown>[] = [setDiff.of(diff)];
      const changed = changedLines(diff, doc.lines);
      const first = !foldedOnce(view.state) && changed.length > 0;
      const scroll = first && atTop(view);
      if (first) {
        // The caret's code stays shown, unless the editor just opened at the top: it moves to the first change.
        const head = view.state.selection.main.head;
        const ranges = unchangedRanges(changed, doc.lines).filter(
          ([from, to]) => scroll || !(head >= doc.line(from).from && head <= doc.line(to).to),
        );
        effects.push(foldLines.of(ranges));
      }
      view.dispatch({ effects });
      if (scroll) {
        // The caret goes to the first change too: it would stay hidden in the fold above.
        const top = doc.line(Math.max(1, changed[0]! - SCROLL_CONTEXT));
        view.dispatch({
          selection: { anchor: doc.line(changed[0]!).from },
          effects: EditorView.scrollIntoView(top.from, { y: "start" }),
        });
      }
      shown = true;
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh().catch(() => {}), DEBOUNCE_MS);
    };
    const unsubscribe = useReview.subscribe((s, prev) => {
      if (s.active !== prev.active || s.files !== prev.files || s.base !== prev.base) schedule();
    });
    // Effects cannot be dispatched while the view is being built.
    queueMicrotask(() => void refresh().catch(() => {}));
    return {
      update(u) {
        if (u.docChanged && (shown || reviewFileAt(path))) schedule();
      },
      destroy() {
        generation++;
        if (timer) clearTimeout(timer);
        unsubscribe();
      },
    };
  });
}

const removedRowsGutter = gutterWidgetClass.of((_view, widget) =>
  widget instanceof RemovedRows ? removedGutter : null,
);

/** The review's extensions for one editor. */
export function reviewEditorExtension(ctx: EditorDocContext): Extension {
  if (ctx.virtual || ctx.large) return [];
  return [marksField, removedRowsGutter, foldUnchanged, tracker(ctx.path)];
}
