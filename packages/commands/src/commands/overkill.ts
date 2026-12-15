import type { Entity } from "@cadweb/doc-model";
import { replaceEntities } from "@cadweb/engine";
import { commandOrNull } from "../dry-run";
import { overkill } from "../modify/overkill";
import { formatNumber, kw } from "../prompt";
import type { Answer, CommandDef } from "../runtime";
import { accepted, ask, commit, say } from "../script";
import { objects } from "./modify";

/**
 * OVERKILL as the reference's command line (-OVERKILL): duplicates deleted, overlapping and
 * end-to-end collinear lines combined, one commit.
 * shortcut: no Ignore (properties always compared), Plines or Associativity options.
 */
export const OVERKILL: CommandDef = {
  name: "OVERKILL",
  aliases: ["-OVERKILL"],
  summary: "Delete duplicate objects and combine overlapping or end-to-end collinear lines.",
  ribbon: { panel: "Modify", label: "Delete Duplicates" },
  *script(ctx) {
    const ids = yield* objects(ctx);
    if (ids.length === 0) return;
    let tol = 0.000001;
    let partial = true;
    let endToEnd = true;
    for (;;) {
      const a = yield* ask({
        kind: "keyword",
        prompt: "Enter an option to change",
        keywords: [kw("Done"), kw("tolerance"), kw("parTial overlap"), kw("Endtoend")],
        default: "Done",
      });
      if (a.kind !== "keyword") return;
      if (a.name === "Done") break;
      if (a.name === "tolerance") {
        const t = yield* ask({
          kind: "distance",
          prompt: "Specify tolerance value",
          base: [0, 0],
          allowNone: true,
          defaultText: formatNumber(tol, 6),
        });
        if (t.kind === "number" && t.n >= 0) tol = t.n;
        else if (t.kind !== "none") return;
        continue;
      }
      const end = a.name === "Endtoend";
      const y: Answer = yield* ask({
        kind: "keyword",
        prompt: end ? "Combine end-to-end" : "Combine partial overlap",
        keywords: [kw("Yes"), kw("No")],
        default: (end ? endToEnd : partial) ? "Yes" : "No",
      });
      if (y.kind !== "keyword") return;
      if (end) endToEnd = y.name === "Yes";
      else partial = y.name === "Yes";
    }
    const doc = ctx.doc();
    const r = overkill(
      ids.map((id) => doc.entities.get(id) as Entity),
      { tol, partial, endToEnd },
    );
    if (r.changes.length > 0) {
      const cmd = accepted(ctx, commandOrNull(replaceEntities, { changes: r.changes }));
      if (!cmd || !(yield* commit(cmd))) return;
    }
    yield* say(`${r.duplicates} duplicate(s) deleted`);
    yield* say(`${r.overlaps} overlapping object(s) or segment(s) deleted`);
  },
};
