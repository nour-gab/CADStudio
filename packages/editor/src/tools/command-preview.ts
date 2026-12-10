import type { Entity } from "@cadweb/doc-model";
import type { Command } from "@cadweb/engine";
import { OpError } from "@cadweb/ops";
import { NO_PREVIEW, type Preview, type ToolContext } from "./types";

/**
 * The command for some arguments, or null when the command rejects them (a degenerate gesture:
 * zero-length line, flat rectangle, overflowing coordinates). Validity is the command's OWN schema,
 * so a tool never keeps a second, drifting copy of the rules, and never emits a command that fails.
 */
export const commandOrNull = <A>(factory: (args: A) => Command, args: A): Command | null => {
  try {
    return factory(args);
  } catch (e) {
    if (e instanceof OpError) return null;
    throw e;
  }
};

/** Ghost ids can never clash with real ones, and say what they stand for. */
export const ghostId = (of: string): string => `ghost:${of}`;

/** Every number in an entity is finite (a move by 1e308 overflows to Infinity). */
const allFinite = (x: unknown): boolean => {
  if (typeof x === "number") return Number.isFinite(x);
  if (Array.isArray(x)) {
    for (const v of x) if (!allFinite(v)) return false;
    return true;
  }
  if (x !== null && typeof x === "object") {
    for (const v of Object.values(x)) if (!allFinite(v)) return false;
  }
  return true;
};

/**
 * Dry-runs a command: the entities it WOULD create or change, built by the command itself against
 * the current drawing with throwaway ghost ids. Null when the command fails, or when its result
 * would not be a valid drawing. Its arguments already passed the command's schema, so the one
 * failure left is arithmetic overflow (a finiteness scan: 6 ms for 100k entities, a full schema
 * parse is 98 ms, too slow for every mouse move). The engine still validates at commit.
 *
 * Ops are read directly (create; patch = shallow merge, null removes) instead of through
 * `applyOps`, which copies the whole entity container per op and would make a 100k-entity move
 * preview quadratic. tools.prop.test.ts checks every ghost against what the engine really commits.
 */
export const dryRun = (command: Command, ctx: ToolContext): Entity[] | null => {
  let n = 0;
  let ops: ReturnType<Command["build"]>;
  try {
    ops = command.build(ctx.doc, {
      registry: ctx.registry,
      ids: { next: () => ghostId(`new-${++n}`) },
    });
  } catch (e) {
    if (e instanceof OpError) return null;
    throw e;
  }
  const ghosts: Entity[] = [];
  for (const op of ops) {
    if (op.t === "entity.create") ghosts.push(op.entity);
    else if (op.t === "entity.patch") {
      const before = ctx.doc.entities[op.id];
      if (!before) return null;
      const next: Record<string, unknown> = { ...before, id: ghostId(op.id) };
      for (const [k, v] of Object.entries(op.set)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      ghosts.push(next as Entity);
    }
  }
  return allFinite(ghosts) ? ghosts : null;
};

/** A command, if a dry run says the engine will accept it; null for a gesture to ignore. */
export const runnable = (command: Command | null, ctx: ToolContext): Command | null =>
  command && dryRun(command, ctx) ? command : null;

/**
 * The preview of a command: its dry run. The ghost cannot disagree with the committed result, and
 * every later command (trim, fillet, offset in M2) gets a preview without writing ghost code.
 */
export const previewOf = (command: Command | null, ctx: ToolContext): Preview => {
  const ghosts = command && dryRun(command, ctx);
  return ghosts ? { ghosts } : NO_PREVIEW;
};
