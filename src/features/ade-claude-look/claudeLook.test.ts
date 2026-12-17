import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { activate, followPopups } from "./index";

// Vitest stubs CSS imports: the rules are read from the files.
const read = (name: string) => readFileSync(resolve(import.meta.dirname, name), "utf8");

/** The selectors of a rule's selector list, split on the commas outside parentheses. */
const parts = (list: string) => {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...out, list.slice(start).trim()];
};

/** The selectors of every rule, comments and at-rules aside. */
const selectors = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .map((block) => block.split("{")[0]!.trim())
    .filter((sel) => sel && !sel.startsWith("@"));

/** Upstream's CSS module files (PromenADE's own `ade-*` features aside), by path. */
const upstreamModules = () => {
  const src = resolve(import.meta.dirname, "../..");
  return readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".module.css") && !/(^|[\\/])ade-/.test(path))
    .map((path) => readFileSync(join(src, path), "utf8"));
};

describe("Claude look", () => {
  it("only names classes upstream still defines, so a change to its markup shows here", () => {
    const css = read("claudeLook.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const names = [...new Set([...css.matchAll(/\[class\*="_([\w-]+)_"\]/g)].map((m) => m[1]!))];
    expect(names).toContain("fieldWrap");
    const modules = upstreamModules();
    const missing = names.filter((name) => !modules.some((text) => new RegExp(`\\.${name}(?![\\w-])`).test(text)));
    expect(missing).toEqual([]);
  });

  it("lays out upstream's composer by its parts: the text, then the bar's leading, toolbar and actions", () => {
    const composer = read("../agents/Composer.module.css");
    for (const part of ["fieldWrap", "field", "bar", "leading", "toolbar", "actions"])
      expect(composer).toMatch(new RegExp(`\\.${part}\\s*\\{`));
    const markup = read("../agents/Composer.tsx");
    expect(markup).toContain("data-agent-composer");
    expect(markup).toContain("data-composer-toolbar");
    const css = read("claudeLook.css").replace(/\s+/g, " ");
    expect(css).toContain('[data-agent-composer] > [class*="_fieldWrap_"]');
    expect(css).toContain('[data-agent-composer] > [class*="_bar_"] > [class*="_actions_"]');
  });

  it("only touches the session view, the New Agent Task page and the popups opened from them", () => {
    const view = selectors(read("claudeLook.css")).flatMap(parts);
    expect(view.length).toBeGreaterThan(10);
    for (const sel of view)
      expect(sel).toMatch(
        /^(div\[class\*="_session_"\]|div\[class\*="_home_"\]|:is\(div\[class\*="_session_"\], div\[class\*="_home_"\]\))/,
      );
    for (const sel of selectors(read("claudePopups.css")).flatMap(parts))
      expect(sel.startsWith("[data-claude-popup]")).toBe(true);
  });

  it("marks the popups opened from a session, not the others", async () => {
    const session = document.createElement("div");
    session.className = "_session_ab12c_1";
    const elsewhere = document.createElement("button");
    document.body.append(session, elsewhere);
    const off = followPopups();
    const open = async (from: Element) => {
      from.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      const popup = document.createElement("div");
      popup.setAttribute("role", "presentation");
      document.body.append(popup);
      await new Promise((r) => setTimeout(r, 0));
      return popup;
    };
    expect((await open(session)).hasAttribute("data-claude-popup")).toBe(true);
    expect((await open(elsewhere)).hasAttribute("data-claude-popup")).toBe(false);
    off();
  });

  it("adds its style sheet while on", () => {
    const off = activate();
    expect(document.querySelector("style[data-ade-claude-look]")).not.toBeNull();
    off();
    expect(document.querySelector("style[data-ade-claude-look]")).toBeNull();
  });
});
