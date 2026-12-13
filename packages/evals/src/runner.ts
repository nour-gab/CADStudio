import { headlessRuntime, type Runtime, runScript } from "@cadweb/commands";
import { createDrawing } from "@cadweb/doc-model";
import { Engine, fixedClock, sequentialIds } from "@cadweb/engine";
import { CHECKERS } from "./checkers";
import type { CheckResult, Task } from "./task";

/**
 * A headless session: a fresh engine with deterministic ports and the command runtime. The eval
 * runner and the parity harness both start here, so a task and a transcript run the same code.
 */
export const session = (): { engine: Engine; runtime: Runtime } => {
  const engine = new Engine({
    drawing: createDrawing("eval"),
    ids: sequentialIds(),
    clock: fixedClock(),
  });
  return { engine, runtime: headlessRuntime(engine) };
};

/** Build the task's start drawing, run `answer` (a `.scr`), and check the result. */
export const runTask = (
  task: Task,
  answer: string,
): CheckResult & { transcript: readonly string[] } => {
  const { engine, runtime } = session();
  runScript(runtime, task.start);
  runScript(runtime, answer);
  const checker = CHECKERS[task.checker];
  if (!checker) throw new Error(`unknown checker "${task.checker}" in task ${task.id}`);
  return { ...checker(engine.doc, task.params, task.tolerance), transcript: runtime.history };
};
