import { defaultCommands, headlessRuntime, type Runtime } from "@cadweb/commands";
import { createDrawing, type Drawing, type Entity, hashDrawing } from "@cadweb/doc-model";
import {
  type Clock,
  type Command,
  commandSpecs,
  copyEntities,
  Engine,
  type IdGenerator,
  memorySink,
  mirrorEntities,
  parseCommand,
  replay,
  rotateEntities,
} from "@cadweb/engine";
import { formatOpError, OpError } from "@cadweb/ops";

export const HELP = `the command line, as in the editor (each space or line end is Enter, a blank line is Enter):
  LINE 0,0 10,0 @0,5        then a blank line ends LINE
  C 5,5 2   REC 0,0 4,3   PL 0,0 5,0 5,5 C   U   REDO   SETVAR OSMODE 0
  #1 #2 M 0,0 5,0           #N picks entity N: noun-verb, or at "Select objects:"
shorthand until those commands exist (Step 27):
  rotate N degrees [cx cy]  mirror N x1 y1 x2 y2    copy N dx dy
any registered command, with JSON arguments (the agent's form):
  <command> {json}          e.g. layer.create {"name": "walls"}
                                 move {"ids": ["#1"], "from": [0, 0], "to": [5, 0]}
  "#N" inside JSON means entity N; angles in JSON are radians
inspect:
  list   layers   commands   log   hash   replay   help   quit  (at Command: only)
(N is the entity number shown by "list", e.g. 1 or #1)`;

const fmt = (n: number): string => String(Number(n.toFixed(3)));
const pt = (p: readonly [number, number]): string => `(${fmt(p[0])}, ${fmt(p[1])})`;

const describe = (e: Entity): string => {
  switch (e.type) {
    case "line":
      return `line     ${pt(e.a)} -> ${pt(e.b)}`;
    case "circle":
      return `circle   centre ${pt(e.c)} r=${fmt(e.r)}`;
    case "arc":
      return `arc      centre ${pt(e.c)} r=${fmt(e.r)}`;
    case "ellipse":
      return `ellipse  centre ${pt(e.c)} ratio=${fmt(e.ratio)}`;
    case "polyline":
      return `polyline ${e.closed ? "closed" : "open"}, ${e.pts.length} points`;
    case "point":
      return `point    ${pt(e.p)}`;
    case "xline":
    case "ray":
      return `${e.type.padEnd(8)} ${pt(e.base)} dir ${pt(e.dir)}`;
  }
};

/** "INVALID r: Too small..." — the same code and field path the agent will get. */
const formatError = (e: unknown): string => {
  if (e instanceof OpError) return `error: ${formatOpError(e)}`;
  return `error: ${e instanceof Error ? e.message : String(e)}`;
};

export type SessionOptions = { ids: IdGenerator; clock: Clock };

/**
 * A text-in, text-out wrapper around the Engine. Free of readline/stdout so it is testable with
 * plain strings; the same shape becomes the agent environment (`@cadweb/env`, M5).
 */
export class Session {
  readonly engine: Engine;
  readonly #opts: SessionOptions;
  readonly #initial: Drawing;
  readonly #sink = memorySink();
  readonly #aliasToId = new Map<number, string>();
  readonly #idToAlias = new Map<string, number>();
  /** The "#N" picks: the selection the commands see (PICKFIRST, then `Select objects:`). */
  #picked: string[] = [];
  readonly runtime: Runtime;

  constructor(opts: SessionOptions) {
    this.#opts = opts;
    this.#initial = createDrawing(opts.ids.next());
    this.engine = new Engine({ ...opts, drawing: this.#initial, sink: this.#sink, source: "cli" });
    // A short number for every entity, the first time it is created. Undoing a delete re-creates
    // the SAME id, so the number is stable.
    this.runtime = headlessRuntime(this.engine, { selection: () => this.#picked });
    this.engine.subscribe(({ record }) => {
      for (const { op } of record.ops) {
        if (op.t === "entity.create" && !this.#idToAlias.has(op.entity.id)) {
          const n = this.#aliasToId.size + 1;
          this.#aliasToId.set(n, op.entity.id);
          this.#idToAlias.set(op.entity.id, n);
        }
      }
    });
  }

  /**
   * Run one line of input and return what to print (the transcript it added, then the prompt
   * waiting for an answer). Never throws.
   */
  run(input: string): string {
    const line = input.trim();
    const name = line.split(/\s+/, 1)[0] ?? "";
    const rest = line.slice(name.length).trim();
    try {
      if (name && rest.startsWith("{")) return this.#json(name, rest);
      if (!this.runtime.running) {
        const out = this.#meta(name.toLowerCase(), rest ? rest.split(/\s+/) : []);
        if (out !== null) return out;
      }
      return this.#type(line);
    } catch (e) {
      return formatError(e);
    }
  }

  /** The command line: every token is one Enter, a blank line is Enter; "#N" picks entity N. */
  #type(line: string): string {
    const from = this.runtime.history.length;
    let ran = false;
    for (const token of line ? line.split(/\s+/) : [""]) {
      if (/^#\d+$/.test(token)) {
        const id = this.#entity(token, token);
        if (!this.#picked.includes(id)) this.#picked = [...this.#picked, id];
      } else {
        this.runtime.submit(token);
        ran = true;
      }
    }
    if (ran && !this.runtime.running) this.#picked = []; // a finished command used its selection
    const out = this.runtime.history.slice(from).map((l) => l.trimEnd());
    if (this.runtime.running) out.push(this.runtime.prompt.trimEnd());
    return out.join("\n");
  }

  // ---------- the agent's form: any registered command, JSON arguments ----------

  #json(name: string, text: string): string {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error("arguments are not valid JSON");
    }
    return this.#exec(parseCommand(name, this.#resolveAliases(raw)), name);
  }

  /** Replace every "#N" string with entity N's real id, anywhere in the arguments. */
  #resolveAliases(v: unknown): unknown {
    if (typeof v === "string" && /^#\d+$/.test(v)) return this.#entity(v, v);
    if (Array.isArray(v)) return v.map((x) => this.#resolveAliases(x));
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.#resolveAliases(x)]));
    return v;
  }

  // ---------- shorthand for humans ----------

  #nums(args: string[], count: number, usage: string): number[] {
    if (args.length < count) throw new Error(`usage: ${usage}`);
    return args.slice(0, count).map((a) => {
      const n = Number(a);
      if (!Number.isFinite(n)) throw new Error(`expected a number, got "${a}"`);
      return n;
    });
  }

  #entity(token: string | undefined, usage: string): string {
    if (!token) throw new Error(`usage: ${usage}`);
    const id = this.#aliasToId.get(Number(token.replace(/^#/, "")));
    if (!id) throw new Error(`no entity "${token}" (try "list")`);
    return id;
  }

  #exec(command: Command, label: string): string {
    this.engine.execute(command);
    return `ok: ${label}`;
  }

  /** The session's own commands, and the shorthand for commands not built yet. Null: not one. */
  #meta(name: string, a: string[]): string | null {
    switch (name) {
      // shortcut: rotate, mirror and copy keep the Part 2 shorthand, until Step 27 adds ROTATE, MIRROR, COPY.
      case "rotate": {
        const usage = "rotate N degrees [cx cy]";
        const id = this.#entity(a[0], usage);
        const [deg] = this.#nums(a.slice(1), 1, usage) as [number];
        const about = (a.length >= 4 ? this.#nums(a.slice(2), 2, usage) : [0, 0]) as [
          number,
          number,
        ];
        return this.#exec(
          rotateEntities({ ids: [id], angle: (deg * Math.PI) / 180, about }),
          "rotated",
        );
      }
      case "mirror": {
        const usage = "mirror N x1 y1 x2 y2";
        const id = this.#entity(a[0], usage);
        const [x1, y1, x2, y2] = this.#nums(a.slice(1), 4, usage) as [
          number,
          number,
          number,
          number,
        ];
        return this.#exec(
          mirrorEntities({ ids: [id], lineA: [x1, y1], lineB: [x2, y2] }),
          "mirrored",
        );
      }
      case "copy": {
        const id = this.#entity(a[0], "copy N dx dy");
        const [dx, dy] = this.#nums(a.slice(1), 2, "copy N dx dy") as [number, number];
        return this.#exec(copyEntities({ ids: [id], from: [0, 0], to: [dx, dy] }), "copied");
      }
      case "list":
        return this.#list();
      case "layers": {
        const { layers, layerOrder } = this.engine.doc;
        return layerOrder
          .map((id) => layers[id])
          .filter((l) => l !== undefined)
          .map(
            (l) =>
              `${l.id}  ${l.name}${l.visible ? "" : " (hidden)"}${l.locked ? " (locked)" : ""}`,
          )
          .join("\n");
      }
      case "commands":
        return [
          ...defaultCommands.all.map(
            (c) => `${[c.name, ...c.aliases].join(" ").padEnd(24)} ${c.summary}`,
          ),
          "agent form (JSON arguments):",
          ...commandSpecs.map((s) => `  ${s.name.padEnd(17)} ${s.summary}`),
        ].join("\n");
      case "log":
        return this.#sink.records.length
          ? this.#sink.records
              .map(
                (r) =>
                  `${r.seq + 1}. ${r.command} [${r.source}] ${r.ops.length} op(s) -> ${r.hashAfter}`,
              )
              .join("\n")
          : "(log is empty)";
      case "hash":
        return this.engine.hash;
      case "replay":
        return this.#replay();
      case "help":
        return HELP;
      default:
        return null;
    }
  }

  #list(): string {
    const { entities } = this.engine.doc;
    const lines = [...this.#aliasToId.entries()].flatMap(([n, id]) => {
      const e = entities.get(id);
      return e ? [`#${n}  ${describe(e)}`] : [];
    });
    return lines.length ? lines.join("\n") : "(empty drawing)";
  }

  /**
   * Two independent checks: a plain replay of every op rebuilds the same drawing, and a fresh
   * engine restored from the log verifies the hash chain and ends with the same undo history.
   */
  #replay(): string {
    const records = this.#sink.records;
    const rebuilt = hashDrawing(replay(this.#initial, records));
    const restored = Engine.restore(this.#initial, records, this.#opts);
    const ok =
      rebuilt === this.engine.hash &&
      restored.hash === this.engine.hash &&
      restored.canUndo === this.engine.canUndo &&
      restored.canRedo === this.engine.canRedo;
    return ok
      ? `replay OK: ${records.length} logged transactions verified and rebuilt (hash ${this.engine.hash})`
      : "replay MISMATCH: this is a bug";
  }
}
