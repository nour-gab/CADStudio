import { headlessRuntime, type Runtime, type RuntimeHost, runScript } from "@cadweb/commands";
import { createDrawing } from "@cadweb/doc-model";
import { Engine, fixedClock, sequentialIds } from "@cadweb/engine";
import { CHECKERS } from "./checkers";
import type { CheckResult, Task } from "./task";

/**
 * A headless session: a fresh engine with deterministic ports and the command runtime. The eval
 * runner and the parity harness both start here, so a task and a transcript run the same code.
 */
export const session = (
  name = "eval",
  clipboard?: RuntimeHost["clipboard"],
): { engine: Engine; runtime: Runtime } => {
  const engine = new Engine({
    drawing: createDrawing(name),
    ids: sequentialIds(name === "eval" ? undefined : name),
    clock: fixedClock(),
  });
  return { engine, runtime: headlessRuntime(engine, clipboard ? { clipboard } : {}) };
};

/** Build the task's start drawing, run `answer` (a `.scr`), and check the result. */
export const runTask = (
  task: Task,
  answer: string,
): CheckResult & { transcript: readonly string[] } => {
  let text: string | null = null;
  const clipboard = {
    write: (t: string) => {
      text = t;
    },
    read: () => text,
  };
  if (task.source) runScript(session("source", clipboard).runtime, task.source);
  const { engine, runtime } = session("eval", clipboard);
  runScript(runtime, task.start);
  runScript(runtime, answer);
  const checker = CHECKERS[task.checker];
  if (!checker) throw new Error(`unknown checker "${task.checker}" in task ${task.id}`);
  return { ...checker(engine.doc, task.params, task.tolerance), transcript: runtime.history };
};
