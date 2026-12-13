import type { Command } from "@cadweb/engine";
import { type DocContext, runnable } from "./dry-run";
import type { Answer, Reply, Request, ScriptContext, Step } from "./runtime";

/**
 * The verbs of a command script. `yield* ask(...)` waits for the user's answer;
 * `yield* commit(...)` runs a command and says whether the engine accepted it.
 */
export function* ask(request: Request): Generator<Step, Answer, Reply> {
  const reply = yield request;
  return reply as Answer;
}

export function* commit(command: Command): Generator<Step, boolean, Reply> {
  const reply = yield { kind: "commit", command };
  return reply.kind === "done" && reply.ok;
}

export function* say(text: string): Generator<Step, void, Reply> {
  yield { kind: "message", text };
}

/** The live drawing and registry, for dry runs. */
export const docOf = (ctx: ScriptContext): DocContext => ({
  doc: ctx.doc(),
  registry: ctx.registry,
});

/** The command, if the engine would accept it now; null for input to ignore (a degenerate click). */
export const accepted = (ctx: ScriptContext, command: Command | null): Command | null =>
  runnable(command, docOf(ctx));
