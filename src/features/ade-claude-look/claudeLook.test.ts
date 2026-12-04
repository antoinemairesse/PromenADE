import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { activate } from "./index";

// Vitest stubs CSS imports: the rules are read from the file.
const css = readFileSync(resolve(import.meta.dirname, "claudeLook.css"), "utf8");

/** The selectors of every rule, comments and at-rules aside. */
const selectors = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .map((block) => block.split("{")[0]!.trim())
    .filter((sel) => sel && !sel.startsWith("@"));

describe("Claude look", () => {
  it("only touches the session view", () => {
    const all = selectors(css).flatMap((s) => s.split(",").map((part) => part.trim()));
    expect(all.length).toBeGreaterThan(10);
    for (const sel of all) expect(sel.startsWith('div[class*="_session_"]')).toBe(true);
  });

  it("adds its style sheet while on", () => {
    const off = activate();
    expect(document.querySelector("style[data-ade-claude-look]")).not.toBeNull();
    off();
    expect(document.querySelector("style[data-ade-claude-look]")).toBeNull();
  });
});
