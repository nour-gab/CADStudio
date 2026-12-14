import {
  type Color,
  createDrawing,
  DEFAULT_LAYER_ID,
  defaultRegistry,
  type Entity,
  EntityStore,
} from "@cadweb/doc-model";
import { Editor, NO_PREVIEW, SpatialIndex } from "@cadweb/editor";
import {
  createCircle,
  createLayer,
  createLine,
  createPoint,
  loadLinetype,
  moveEntities,
  updateLayer,
} from "@cadweb/engine";
import { arbActions, createTestEngine, freshEngine, runAction } from "@cadweb/engine/testkit";
import { bboxExpand, bboxesIntersect } from "@cadweb/geometry";
import { type Camera, createCamera, pixelSize, visibleBounds } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildScene,
  COLORS,
  CULL_MARGIN_PX,
  dashArray,
  PALETTES,
  SceneBuilder,
  type SceneInput,
  sceneInput,
  snapTooltip,
} from "./scene";
import { renderSvg } from "./svg/svg-renderer";

const camera = createCamera(200, 100);
const make = () => {
  const editor = new Editor({ engine: createTestEngine(), gridSize: 0 });
  editor.vars.set("AUTOSNAP", 7); // no polar tracking: these ghosts follow the raw cursor
  return { editor, input: (cam: Camera = camera) => sceneInput(editor, cam) };
};
const idsOf = (editor: Editor) => [...editor.engine.doc.entities.ids()];
const RED: Color = { kind: "rgb", r: 255, g: 0, b: 0 };
const recolor = (id: string, color: Color) => ({
  name: "test.colour",
  args: {},
  build: () => [{ t: "entity.patch" as const, id, set: { color } }],
});

describe("buildScene: examples", () => {
  it("includes visible entities in draw order, with their layer colour and their primitives", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    const scene = buildScene(input());
    expect(scene.entities.map((e) => e.entity.type)).toEqual(["line", "circle"]);
    expect(scene.entities[0]?.color).toBe(COLORS.ink); // the default layer is white: colour 7
    expect(scene.entities[1]?.primitives).toEqual([{ kind: "circle", c: [0, 0], r: 5 }]);
    expect(scene.palette).toBe(COLORS);
  });

  it("COLORTHEME 1 draws on the light palette, colour 7 in dark ink; other colours stay", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    editor.engine.execute(recolor(idsOf(editor)[1] as string, RED));
    const builder = new SceneBuilder();
    const dark = builder.build(input());
    editor.vars.set("COLORTHEME", 1);
    const light = builder.build(input());
    expect(light.palette).toBe(PALETTES.light);
    expect(light.entities.map((e) => e.color)).toEqual([PALETTES.light.ink, "#ff0000"]);
    expect(light.entities).not.toBe(dark.entities); // the cache notices the theme
    expect(renderSvg(light)).toContain(`fill="${PALETTES.light.background}"`);
  });

  it("culls entities outside the camera's view", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] })); // on screen
    editor.engine.execute(createLine({ a: [5000, 5000], b: [5010, 5000] })); // far away
    expect(buildScene(input()).entities).toHaveLength(1);
  });

  it("an entity's own colour beats its layer's", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(recolor(idsOf(editor)[0] as string, RED));
    expect(buildScene(input()).entities[0]?.color).toBe("#ff0000");
  });

  it("ACI colours go through the palette table; ACI 7 and ByBlock draw in the ink", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [id] = idsOf(editor) as [string];
    const colorOf = (c: Color) => {
      editor.engine.execute(recolor(id, c));
      return buildScene(input()).entities[0]?.color;
    };
    expect(colorOf({ kind: "aci", index: 5 })).toBe("#0000ff");
    expect(colorOf({ kind: "aci", index: 7 })).toBe(COLORS.ink);
    expect(colorOf({ kind: "byblock" })).toBe(COLORS.ink);
  });

  it("marks selected entities", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [a, b] = idsOf(editor) as [string, string];
    editor.selection.set([b]);
    expect(buildScene(input()).entities.map((e) => [e.key, e.selected])).toEqual([
      [a, false],
      [b, true],
    ]);
  });

  it("does not draw entities on hidden layers", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(updateLayer({ id: editor.layerId, set: { visible: false } }));
    expect(buildScene(input()).entities).toHaveLength(0);
  });

  it("carries the tool's ghosts (as primitives), snap marker and grid", () => {
    const { editor } = make();
    editor.gridSize = 10;
    editor.setTool("line");
    editor.pointer({ type: "down", world: [0, 0], pixelSize: 1 });
    editor.pointer({ type: "move", world: [31, 29], pixelSize: 1 });
    const zoomedIn = { ...camera, zoom: 2 }; // 10 units = 20 px: comfortable
    const scene = buildScene(sceneInput(editor, zoomedIn));
    expect(scene.ghosts).toEqual([[{ kind: "segment", a: [0, 0], b: [30, 30] }]]);
    expect(scene.snap).toEqual({ point: [30, 30], kind: "grid" });
    expect(scene.gridSpacing).toBe(10);
    editor.gridSize = 0;
    expect(buildScene(sceneInput(editor, zoomedIn)).gridSpacing).toBeNull();
  });

  it("moving an entity far away takes it out of view", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const [id] = idsOf(editor) as [string];
    expect(buildScene(input()).entities).toHaveLength(1);
    editor.engine.execute(moveEntities({ ids: [id], from: [0, 0], to: [9999, 0] }));
    expect(buildScene(input()).entities).toHaveLength(0);
  });
});

describe("SceneBuilder: reuse between frames", () => {
  it("a mouse move reuses the entity list itself (only the overlay is new)", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.setTool("line");
    const builder = new SceneBuilder();
    // a tiny pixel size: nothing within snapping distance, the ghost follows the raw cursor
    editor.pointer({ type: "down", world: [0, 5], pixelSize: 0.01 });
    editor.pointer({ type: "move", world: [3, 3], pixelSize: 0.01 });
    const first = builder.build(input());
    editor.pointer({ type: "move", world: [7, 7], pixelSize: 0.01 });
    const second = builder.build(input());
    expect(second.entities).toBe(first.entities);
    // ...while the overlay follows the cursor
    expect(second.ghosts).not.toEqual(first.ghosts);
    expect(second.ghosts).toEqual(buildScene(input()).ghosts);
  });

  it("an edit rebuilds the list but keeps every untouched SceneEntity object", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    editor.engine.execute(createLine({ a: [0, 5], b: [10, 5] }));
    const [a, b] = idsOf(editor) as [string, string];
    const builder = new SceneBuilder();
    const before = builder.build(input());
    editor.engine.execute(moveEntities({ ids: [b], from: [0, 0], to: [1, 1] }));
    const after = builder.build(input());
    expect(after.entities).not.toBe(before.entities);
    expect(after.entities[0]).toBe(before.entities[0]); // `a` untouched: same object
    expect(after.entities[0]?.key).toBe(a);
    expect(after.entities[1]).not.toBe(before.entities[1]);
  });

  it("a layer colour change is seen even though no entity object changed", () => {
    const { editor, input } = make();
    editor.engine.execute(createLine({ a: [0, 0], b: [10, 0] }));
    const builder = new SceneBuilder();
    builder.build(input());
    editor.engine.execute(updateLayer({ id: editor.layerId, set: { color: 3 } }));
    expect(builder.build(input()).entities[0]?.color).toBe("#00ff00");
  });
});

const arbCamera: fc.Arbitrary<Camera> = fc.record({
  cx: fc.double({ min: -5000, max: 5000, noNaN: true }),
  cy: fc.double({ min: -5000, max: 5000, noNaN: true }),
  zoom: fc.double({ min: 0.01, max: 20, noNaN: true }),
  width: fc.integer({ min: 100, max: 2000 }),
  height: fc.integer({ min: 100, max: 2000 }),
});

/** A scene input straight from an engine and an index kept in step with it. */
const tracked = () => {
  const { engine } = freshEngine();
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  const input = (camera: Camera, selection: readonly string[] = []): SceneInput => ({
    doc: engine.doc,
    registry: defaultRegistry,
    index,
    selection,
    preview: NO_PREVIEW,
    snap: null,
    camera,
    gridSize: 0,
  });
  return { engine, input };
};

describe("buildScene: properties", () => {
  it("culling keeps exactly the visible-layer entities whose bounds touch the padded viewport", () => {
    fc.assert(
      fc.property(arbActions, arbCamera, (actions, camera) => {
        const { engine, input } = tracked();
        for (const a of actions) runAction(engine, a);
        const scene = buildScene(input(camera));
        const window = bboxExpand(visibleBounds(camera), CULL_MARGIN_PX * pixelSize(camera));
        const doc = engine.doc;
        const brute = doc.entities
          .values()
          .filter((e) => doc.layers[e.layerId]?.visible)
          .filter((e) => bboxesIntersect(defaultRegistry.bounds(e), window))
          .map((e) => e.id)
          .sort();
        expect(scene.entities.map((e) => e.key)).toEqual(brute); // ids sort in draw order
        for (const e of scene.entities) expect(e.color).toMatch(/^#[0-9a-f]{6}$/);
      }),
    );
  });

  it("the cache is invisible: a builder fed any frame sequence equals building each from scratch", () => {
    // Each step changes something (the drawing, the selection, the camera) or nothing at all.
    const arbStep = fc.oneof(
      fc.record({ k: fc.constant("act" as const), actions: arbActions }),
      fc.record({ k: fc.constant("select" as const), n: fc.nat(), m: fc.nat() }),
      fc.record({ k: fc.constant("camera" as const), camera: arbCamera }),
      fc.record({ k: fc.constant("same" as const) }),
      fc.record({
        k: fc.constant("colour" as const),
        n: fc.nat(),
        c: fc.constantFrom<Color>(RED, { kind: "aci", index: 7 }, { kind: "aci", index: 30 }),
      }),
    );
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 12 }), (steps) => {
        const { engine, input } = tracked();
        const builder = new SceneBuilder();
        let camera: Camera = { cx: 0, cy: 0, zoom: 0.5, width: 800, height: 600 };
        let selection: readonly string[] = [];
        let prev = builder.build(input(camera, selection));
        for (const s of steps) {
          const ids = [...engine.doc.entities.ids()];
          if (s.k === "act") for (const a of s.actions) runAction(engine, a);
          if (s.k === "select") selection = [ids[s.n % (ids.length || 1)] ?? "nope"];
          if (s.k === "camera") camera = s.camera;
          if (s.k === "colour" && ids.length)
            engine.execute(recolor(ids[s.n % ids.length] as string, s.c));
          const next = builder.build(input(camera, selection));
          expect(next).toEqual(buildScene(input(camera, selection)));
          if (s.k === "same") expect(next.entities).toBe(prev.entities);
          // an unchanged entity keeps its SceneEntity object
          const old = new Map(prev.entities.map((e) => [e.key, e]));
          for (const e of next.entities) {
            const o = old.get(e.key);
            if (
              o &&
              o.entity === e.entity &&
              o.color === e.color &&
              o.selected === e.selected &&
              o.dash === e.dash &&
              o.faded === e.faded &&
              o.glyph === e.glyph
            )
              expect(e).toBe(o);
          }
          prev = next;
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("ghost primitives come from the registry, like entities", () => {
  it("a rectangle ghost is four segments", () => {
    const { editor } = make();
    editor.setTool("rect");
    editor.pointer({ type: "down", world: [0, 0], pixelSize: 1 });
    editor.pointer({ type: "move", world: [4, 3], pixelSize: 1 });
    const [ghost] = buildScene(sceneInput(editor, camera)).ghosts;
    expect(ghost).toHaveLength(4);
    expect((ghost ?? []).every((p) => p.kind === "segment")).toBe(true);
  });

  it("works with any entity the registry knows (no switch on type in the renderer)", () => {
    const e: Entity = {
      id: "p",
      type: "polyline",
      layerId: "layer-0",
      closed: false,
      pts: [
        [0, 0],
        [1, 1],
        [2, 0],
      ],
    };
    const doc = { ...createDrawing("d"), entities: EntityStore.from([e]) };
    const index = new SpatialIndex();
    index.rebuild(doc);
    const scene = buildScene({
      doc,
      registry: defaultRegistry,
      index,
      selection: [],
      preview: NO_PREVIEW,
      snap: null,
      camera,
      gridSize: 0,
    });
    expect(scene.entities[0]?.primitives).toEqual(defaultRegistry.primitives(e));
  });
});

describe("Step 22: layer state and linetypes in the scene", () => {
  it("off and frozen layers are not drawn; locked ones fade; a layer's linetype dashes", () => {
    const { editor, input } = make();
    const e = editor.engine;
    e.execute(loadLinetype({ name: "HIDDEN" }));
    for (const name of ["Off", "Frz", "Lck"]) e.execute(createLayer({ name }));
    const id = (n: string) => Object.values(e.doc.layers).find((l) => l.name === n)?.id as string;
    e.execute(updateLayer({ id: id("Off"), set: { visible: false } }));
    e.execute(updateLayer({ id: id("Frz"), set: { frozen: true } }));
    e.execute(updateLayer({ id: id("Lck"), set: { locked: true, linetype: "HIDDEN" } }));
    for (const [i, n] of ["Off", "Frz", "Lck"].entries())
      e.execute(createLine({ a: [0, i], b: [50, i], layerId: id(n) }));
    const scene = buildScene(input());
    expect(scene.entities.map((x) => [x.entity.layerId, x.faded, x.dash])).toEqual([
      [id("Lck"), true, expect.stringMatching(/^[\d.]+ [\d.]+$/)],
    ]);
    expect(renderSvg(scene)).toContain('stroke-opacity="0.5"');
  });

  it("dashArray: LTSCALE × entity ltscale ÷ pixel size; too dense draws solid", () => {
    const d = createDrawing("d");
    const doc = {
      ...d,
      linetypes: { ...d.linetypes, HIDDEN: { name: "HIDDEN", description: "", pattern: [6, -3] } },
      vars: { LTSCALE: 2 },
    };
    const line: Entity = {
      id: "a",
      type: "line",
      layerId: DEFAULT_LAYER_ID,
      a: [0, 0],
      b: [100, 0],
    };
    const hidden: Entity = { ...line, linetype: "hidden" };
    expect(dashArray(doc, hidden, 1)).toBe("12 6");
    expect(dashArray(doc, hidden, 4)).toBe("3 1.5");
    expect(dashArray(doc, hidden, 100)).toBe("");
    expect(dashArray(doc, line, 1)).toBe("");
    expect(dashArray(doc, { ...hidden, ltscale: 0.5 }, 1)).toBe("6 3");
  });
});

describe("Step 24: the drafting tooltip", () => {
  it("polar shows the length with LUPREC and the angle with AUPREC (the reference's defaults: 4 and 0)", () => {
    const editor = new Editor({ engine: createTestEngine(), gridSize: 0 });
    editor.typed("_LINE");
    editor.typed("0,0");
    editor.pointer({ type: "move", world: [-50.2, 0.3], pixelSize: 1 });
    expect(snapTooltip(editor)).toBe("Polar: 50.2000 < 180°");
    editor.vars.set("AUPREC", 2);
    editor.vars.set("LUPREC", 1);
    expect(snapTooltip(editor)).toBe("Polar: 50.2 < 180.00°");
  });
});

describe("Step 25: POINT glyphs (PDMODE, PDSIZE)", () => {
  it("draws the style at the absolute size; a relative size follows the zoom", () => {
    const { editor, input } = make();
    editor.engine.execute(createPoint({ p: [0, 0] }));
    editor.vars.set("PDMODE", 3);
    editor.vars.set("PDSIZE", 2);
    expect(buildScene(input()).entities[0]?.primitives).toEqual([
      { kind: "segment", a: [-1, -1], b: [1, 1] },
      { kind: "segment", a: [-1, 1], b: [1, -1] },
    ]);
    editor.vars.set("PDMODE", 34); // a plus in a circle
    editor.vars.set("PDSIZE", -10); // 10% of the view height
    const builder = new SceneBuilder();
    const at = (zoom: number) =>
      builder.build(input({ ...camera, zoom })).entities[0]?.primitives.at(-1);
    expect(at(1)).toEqual({ kind: "circle", c: [0, 0], r: 5 }); // 100 px high: 10 units
    expect(at(2)).toEqual({ kind: "circle", c: [0, 0], r: 2.5 });
  });
});
