/**
 * Reading the arguments of PromenADE's MCP tools (crates/ide-host/src/mcp/promenade.rs): the
 * schema says what an agent should send, but what it sends is checked here; a bad argument is
 * an error the agent reads and corrects.
 */

export type Args = Record<string, unknown>;

export function asArgs(value: unknown): Args {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Arguments must be an object");
  return value as Args;
}

export function str(args: Args, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || !value.trim()) throw new Error(`\`${name}\` must be a non-empty string`);
  return value.trim();
}

export function optStr(args: Args, name: string): string | null {
  return args[name] == null || args[name] === "" ? null : str(args, name);
}

export function int(args: Args, name: string, min = 1): number {
  const value = args[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min)
    throw new Error(`\`${name}\` must be an integer of at least ${min}`);
  return value;
}

export function optInt(args: Args, name: string, min = 1): number | null {
  return args[name] == null ? null : int(args, name, min);
}

export function oneOf<T extends string>(args: Args, name: string, values: readonly T[], fallback?: T): T {
  const value = args[name] ?? fallback;
  if (typeof value !== "string" || !values.includes(value as T))
    throw new Error(`\`${name}\` must be one of ${values.join(", ")}`);
  return value as T;
}

export function list(args: Args, name: string): unknown[] {
  const value = args[name];
  if (!Array.isArray(value) || !value.length) throw new Error(`\`${name}\` must be a non-empty array`);
  return value;
}
