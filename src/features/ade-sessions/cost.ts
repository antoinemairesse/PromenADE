/**
 * What a session's card says about its model: the model's name, what the session has cost, and
 * how full its context window is.
 *
 * The cost is the one the agent reports (Claude Code reports what the session would cost on the
 * API, subscription or not), summed over the agent's restarts (`costLedger.ts`); without one, it is estimated from the turns' token counts at the
 * model's public API prices. Cache writes are not reported per turn, so an estimate is a little
 * low.
 */
import type { AgentEntry, AgentTask, AgentTokens } from "@/bindings";
import { costTotal, reportedCost, type CostRecord } from "./costLedger";

/** A Claude model family and version, from an id or a name: `claude-opus-4-5`, `Opus 4.5`, `opus`. */
export interface ClaudeModel {
  family: "fable" | "mythos" | "opus" | "sonnet" | "haiku";
  /** `4.5`; `null` for an alias (`opus`), which is the family's latest model. */
  version: number | null;
}

const FAMILY = /\b(fable|mythos|opus|sonnet|haiku)\b(?:[\s_-]*(\d+(?:[.-]\d)?)(?!\d))?/i;

export function claudeModelOf(text: string | null | undefined): ClaudeModel | null {
  const m = FAMILY.exec(String(text ?? "").replace(/^claude-/i, ""));
  if (!m) return null;
  const family = m[1]!.toLowerCase() as ClaudeModel["family"];
  return { family, version: m[2] ? Number(m[2].replace("-", ".")) : null };
}

/** US dollars per million tokens. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
}

/** Anthropic's public API prices (claude.com/pricing, November 2026): newest first in each family. */
const PRICES: Record<ClaudeModel["family"], Array<[minVersion: number, price: Price]>> = {
  fable: [
    [5.2, { input: 8, output: 40, cacheRead: 0.2 }],
    [0, { input: 10, output: 50, cacheRead: 1 }],
  ],
  mythos: [
    [5.2, { input: 8, output: 40, cacheRead: 0.2 }],
    [0, { input: 10, output: 50, cacheRead: 1 }],
  ],
  opus: [
    [5.5, { input: 4, output: 20, cacheRead: 0.2 }],
    [4.5, { input: 5, output: 25, cacheRead: 0.5 }],
    [0, { input: 15, output: 75, cacheRead: 1.5 }],
  ],
  sonnet: [
    [5.5, { input: 2, output: 10, cacheRead: 0.1 }],
    [5, { input: 2, output: 10, cacheRead: 0.2 }],
    [0, { input: 3, output: 15, cacheRead: 0.3 }],
  ],
  haiku: [
    [5.5, { input: 0.1, output: 0.5, cacheRead: 0.01 }],
    [4.5, { input: 1, output: 5, cacheRead: 0.1 }],
    [3.5, { input: 0.8, output: 4, cacheRead: 0.08 }],
    [0, { input: 0.25, output: 1.25, cacheRead: 0.03 }],
  ],
};

export function priceOf(model: ClaudeModel): Price {
  const tiers = PRICES[model.family];
  return (model.version == null ? tiers[0] : (tiers.find(([min]) => model.version! >= min) ?? tiers.at(-1)))![1];
}

/** The text that names the session's model: its model setting's value, name and description. */
function modelSetting(task: Pick<AgentTask, "config" | "model">): { texts: string[] } {
  const option = task.config?.find((o) => o.category === "model");
  const value = option?.current ?? task.model ?? null;
  const choice = option?.values.find((v) => v.value === value);
  return { texts: [choice?.name, choice?.description, value].filter((t): t is string => !!t) };
}

/** The session's Claude model, when its setting names one: the most precise mention (with a version) wins. */
export function sessionModel(task: Pick<AgentTask, "config" | "model">): ClaudeModel | null {
  const models = modelSetting(task)
    .texts.map(claudeModelOf)
    .filter((m): m is ClaudeModel => !!m);
  return models.find((m) => m.version != null) ?? models[0] ?? null;
}

const capitalize = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The model the session runs on, as Claude names it ("Opus 4.5"); else its setting's name. */
export function modelName(task: Pick<AgentTask, "config" | "model">): string | null {
  const model = sessionModel(task);
  if (model) return capitalize(model.family) + (model.version != null ? ` ${model.version}` : "");
  return modelSetting(task).texts[0]?.replace(/\s*\(recommended\)/i, "") ?? null;
}

/**
 * What `tokens` cost at `price`. Claude Code counts cached tokens apart from the input; other
 * agents count them in it (`inputIncludesCached`).
 */
export function tokensCost(tokens: AgentTokens, price: Price, inputIncludesCached = false): number {
  const fresh = inputIncludesCached ? Math.max(0, tokens.input - tokens.cached) : tokens.input;
  return (fresh * price.input + tokens.cached * price.cacheRead + tokens.output * price.output) / 1_000_000;
}

export interface SessionCost {
  /** US dollars. */
  amount: number;
  /** Estimated from the token counts, not reported by the agent. */
  estimated: boolean;
}

/**
 * What the session has cost: as the agent reports it, with what its earlier processes spent
 * (`record`, see `costLedger.ts`), else estimated from its turns' tokens.
 */
export function sessionCost(
  task: Pick<AgentTask, "usage" | "config" | "model" | "provider">,
  entries: readonly AgentEntry[] | undefined,
  record?: CostRecord,
): SessionCost | null {
  const total = costTotal(record, reportedCost(task));
  if (total != null) return { amount: total, estimated: false };
  const model = sessionModel(task);
  if (!model || !entries) return null;
  const price = priceOf(model);
  let amount = 0;
  let turns = 0;
  for (const entry of entries) {
    if (entry.type !== "user" || !entry.turnTokens) continue;
    amount += tokensCost(entry.turnTokens, price, task.provider !== "claude");
    turns++;
  }
  return turns ? { amount, estimated: true } : null;
}

/** "$0.42", "$12.30", "<$0.01". */
export function dollars(amount: number): string {
  if (amount > 0 && amount < 0.01) return "<$0.01";
  return `$${amount.toFixed(amount >= 100 ? 0 : 2)}`;
}

/** `850`, `84k`, `1.2M`. */
export function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return `${Math.round(n)}`;
}

/** How full the context window is: green below half, amber below 80%, then red. */
export type ContextTone = "ok" | "warning" | "danger";

export function contextOf(task: Pick<AgentTask, "usage">): {
  used: number;
  size: number;
  percent: number;
  tone: ContextTone;
} | null {
  const usage = task.usage;
  if (!usage || usage.size <= 0) return null;
  const share = usage.used / usage.size;
  return {
    used: usage.used,
    size: usage.size,
    percent: Math.min(100, Math.round(share * 100)),
    tone: share >= 0.8 ? "danger" : share >= 0.5 ? "warning" : "ok",
  };
}
