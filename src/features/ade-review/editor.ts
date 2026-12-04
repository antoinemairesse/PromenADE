/**
 * Simple review in the real editor: while a review runs, the lines of a reviewed file that
 * changed since the review base are highlighted (added, modified), and the text removed
 * there shows above them in a read-only block, as in a GitLab merge request. The editor stays
 * the normal one: editing, Ctrl+click and every other feature keep working.
 */
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import type { EditorDocContext } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { commands } from "@/platform/ipc";
import { lineMarks, type LineMarks } from "./model";
import { baseText, reviewFileAt, useReview } from "./store";

const setMarks = StateEffect.define<LineMarks | null>();

class RemovedText extends WidgetType {
  constructor(readonly lines: readonly string[]) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return other instanceof RemovedText && other.lines.join("\n") === this.lines.join("\n");
  }
  override toDOM(): HTMLElement {
    const block = document.createElement("div");
    block.className = "ade-review-removed";
    block.setAttribute("aria-label", tx("Removed lines"));
    for (const line of this.lines) {
      const row = document.createElement("div");
      row.className = "ade-review-removed-line";
      row.textContent = line || "​";
      block.append(row);
    }
    return block;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

const addedLine = Decoration.line({ class: "ade-review-added" });
const modifiedLine = Decoration.line({ class: "ade-review-modified" });

/** The decorations of `marks` in `state`'s document; lines past its end are ignored. */
export function reviewDecorations(state: EditorState, marks: LineMarks): DecorationSet {
  const count = state.doc.lines;
  const items: Array<{ from: number; deco: Decoration; order: number }> = [];
  for (const removal of marks.removals) {
    const atEnd = removal.line >= count;
    const line = state.doc.line(Math.min(removal.line, count - 1) + 1);
    items.push({
      from: atEnd ? line.to : line.from,
      deco: Decoration.widget({ widget: new RemovedText(removal.lines), block: true, side: atEnd ? 1 : -1 }),
      order: 0,
    });
  }
  const lineDeco = (lines: readonly number[], deco: Decoration) => {
    for (const n of lines) if (n < count) items.push({ from: state.doc.line(n + 1).from, deco, order: 1 });
  };
  lineDeco(marks.added, addedLine);
  lineDeco(marks.modified, modifiedLine);
  items.sort((a, b) => a.from - b.from || a.order - b.order);
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, deco } of items) builder.add(from, from, deco);
  return builder.finish();
}

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setMarks)) deco = e.value ? reviewDecorations(tr.state, e.value) : Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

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
        if (shown) view.dispatch({ effects: setMarks.of(null) });
        shown = false;
        return;
      }
      const text = view.state.doc.toString();
      const hunks = await commands.vcsDiffHunks(await baseText(file), text);
      // A newer refresh or an edit since: that one's result counts.
      if (run !== generation || view.state.doc.toString() !== text) return;
      view.dispatch({ effects: setMarks.of(lineMarks(hunks)) });
      shown = true;
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh().catch(() => {}), DEBOUNCE_MS);
    };
    const unsubscribe = useReview.subscribe((s, prev) => {
      if (s.active !== prev.active || s.files !== prev.files || s.base !== prev.base) schedule();
    });
    void refresh().catch(() => {});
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

/** The review's extensions for one editor. */
export function reviewEditorExtension(ctx: EditorDocContext): Extension {
  if (ctx.virtual || ctx.large) return [];
  return [marksField, tracker(ctx.path)];
}
