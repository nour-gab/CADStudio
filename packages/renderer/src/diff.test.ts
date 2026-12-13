import { defaultRegistry } from "@cadweb/doc-model";
import { Editor, NO_PREVIEW, SpatialIndex } from "@cadweb/editor";
import { createLine, moveEntities } from "@cadweb/engine";
import { arbActions, createTestEngine, freshEngine, runAction } from "@cadweb/engine/testkit";
import type { Camera } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { diffScene } from "./diff";
import { buildScene, type Scene, SceneBuilder, sceneInput } from "./scene";

const camera: Camera = { cx: 0, cy: 0, zoom: 1, width: 400, height: 300 };
const frame = (editor: Editor, cam: Camera = camera): Scene => buildScene(sceneInput(editor, cam));
const make = () => new Editor({ engine: createTestEngine(), gridSize: 0 });
const ids = (e: Editor) => [...e.engine.doc.entities.ids()];
const NONE = { added: [], updated: [], removed: [] };

describe("diffScene: examples", () => {
  it("the first frame adds everything", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const d = diffScene(null, frame(e));
    expect(d.added).toHaveLength(1);
    expect(d.cameraChanged).toBe(true);
  });

  it("an identical frame changes nothing at all", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    expect(diffScene(frame(e), frame(e))).toEqual({ ...NONE, cameraChanged: false });
  });

  it("adding an entity adds only that one", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const known = new Set(ids(e));
    const before = frame(e);
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const d = diffScene(before, frame(e));
    expect(d.added).toHaveLength(1);
    expect(known.has(d.added[0]?.key ?? "")).toBe(false);
    expect([d.updated, d.removed]).toEqual([[], []]);
  });

  it("moving one entity updates only that one (the others are the same objects)", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [first] = ids(e) as [string];
    const before = frame(e);
    e.engine.execute(moveEntities({ ids: [first], from: [0, 0], to: [1, 1] }));
    const d = diffScene(before, frame(e));
    expect(d.updated.map((x) => x.key)).toEqual([first]);
    expect(d.added).toEqual([]);
  });

  it("selecting updates only the entity whose highlight changed", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    e.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [first] = ids(e) as [string];
    const before = frame(e);
    e.selection.set([first]);
    expect(diffScene(before, frame(e)).updated.map((x) => x.key)).toEqual([first]);
  });

  it("undoing reports the removed key; panning reports a camera change but no entity work", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [only] = ids(e) as [string];
    const before = frame(e);
    e.undo();
    expect(diffScene(before, frame(e)).removed).toEqual([only]);

    e.redo();
    const d = diffScene(frame(e), frame(e, { ...camera, cx: 1 }));
    expect(d).toEqual({ ...NONE, cameraChanged: true });
  });

  it("reports an entity whose colour changed even though the document entity is identical", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const a = frame(e);
    const [se] = a.entities;
    if (!se) throw new Error("expected one entity");
    const b: Scene = { ...a, entities: [{ ...se, color: "#123456" }] };
    expect(diffScene(a, b).updated.map((x) => x.key)).toEqual([se.key]);
  });

  it("with a SceneBuilder, a mouse move is no entity work at all (the same list)", () => {
    const e = make();
    e.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    e.setTool("line");
    const builder = new SceneBuilder();
    const a = builder.build(sceneInput(e, camera));
    e.pointer({ type: "move", world: [5, 5], pixelSize: 1 });
    const b = builder.build(sceneInput(e, camera));
    expect(b.entities).toBe(a.entities);
    expect(diffScene(a, b)).toEqual({ ...NONE, cameraChanged: false });
    // the same list under another camera is still a camera change
    expect(diffScene(a, { ...b, camera: { ...camera, zoom: 2 } }).cameraChanged).toBe(true);
  });
});

describe("diffScene: properties", () => {
  const big: Camera = { cx: 0, cy: 0, zoom: 0.01, width: 2000, height: 2000 }; // sees everything

  it("applying the diff to the previous frame reproduces the next frame (fresh or cached scenes)", () => {
    fc.assert(
      fc.property(arbActions, arbActions, fc.boolean(), (first, second, cached) => {
        const { engine } = freshEngine();
        const index = new SpatialIndex();
        index.rebuild(engine.doc);
        engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
        const builder = new SceneBuilder();
        const snapshot = () => {
          const input = {
            doc: engine.doc,
            registry: defaultRegistry,
            index,
            selection: [],
            preview: NO_PREVIEW,
            snap: null,
            camera: big,
            gridSize: 0,
          };
          return cached ? builder.build(input) : buildScene(input);
        };

        for (const a of first) runAction(engine, a);
        const prev = snapshot();
        for (const a of second) runAction(engine, a);
        const next = snapshot();

        const d = diffScene(prev, next);
        const rebuilt = new Map(prev.entities.map((e) => [e.key, e]));
        for (const k of d.removed) rebuilt.delete(k);
        for (const e of [...d.added, ...d.updated]) rebuilt.set(e.key, e);

        expect([...rebuilt.keys()].sort()).toEqual(next.entities.map((e) => e.key).sort());
        for (const e of next.entities) {
          expect(rebuilt.get(e.key)).toEqual(e);
          expect(rebuilt.get(e.key)?.entity).toBe(e.entity); // structural sharing: same objects
        }
        const prevKeys = new Set(prev.entities.map((e) => e.key));
        for (const e of d.updated) expect(prevKeys.has(e.key)).toBe(true);
        for (const e of d.added) expect(prevKeys.has(e.key)).toBe(false);
        // nothing is reported updated that looks the same
        for (const e of d.updated) {
          const o = prev.entities.find((p) => p.key === e.key);
          const same =
            o?.entity === e.entity &&
            o.color === e.color &&
            o.selected === e.selected &&
            o.dash === e.dash &&
            o.faded === e.faded;
          expect(same).toBe(false);
        }
      }),
    );
  });
});
