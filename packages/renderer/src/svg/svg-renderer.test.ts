import { DEFAULT_LAYER_ID, defaultRegistry, type Entity } from "@cadweb/doc-model";
import { Editor, NO_PREVIEW, type SnapKind, SpatialIndex } from "@cadweb/editor";
import { createCircle, createLine, createRectangle } from "@cadweb/engine";
import { arbActions, createTestEngine, freshEngine, runAction } from "@cadweb/engine/testkit";
import type { Primitive } from "@cadweb/geometry";
import { type Camera, createCamera } from "@cadweb/view";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildScene, COLORS, type Scene, SceneBuilder, sceneInput } from "../scene";
import { CLIP_MARGIN_PX, toScreen } from "../screen";
import { renderSvg, SvgRenderer } from "./svg-renderer";

// 200 x 100 screen, zoom 2, centred on the origin: world (0,0) is at pixel (100, 50).
const cam: Camera = { ...createCamera(200, 100), zoom: 2 };
const base: Scene = {
  camera: cam,
  palette: { ...COLORS, background: "#000000" },
  entities: [],
  ghosts: [],
  box: undefined,
  grips: [],
  acquired: [],
  lasso: undefined,
  gripSize: 5,
  hover: undefined,
  snap: undefined,
  gridSpacing: null,
};
const withEntity = (
  entity: Entity,
  over: Partial<{ color: string; selected: boolean }> = {},
): Scene => ({
  ...base,
  entities: [
    {
      key: entity.id,
      entity,
      color: over.color ?? "#ffffff",
      selected: over.selected ?? false,
      fills: defaultRegistry.fills(entity),
      glyph: "",
      dash: "",
      faded: false,
      primitives: defaultRegistry.primitives(entity),
    },
  ],
});
const line: Entity = { id: "l", type: "line", layerId: DEFAULT_LAYER_ID, a: [0, 0], b: [10, 10] };
const seg = (a: [number, number], b: [number, number]): Primitive => ({ kind: "segment", a, b });

describe("renderSvg: examples", () => {
  it("wraps everything in an svg element sized like the camera, with a background", () => {
    const svg = renderSvg(base);
    expect(svg).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">',
    );
    expect(svg).toContain('<rect width="200" height="100" fill="#000000"/>');
    expect(svg.endsWith("</svg>")).toBe(true);
  });

  it("draws a line in screen coordinates, with y flipped", () => {
    // world (0,0) -> (100,50); world (10,10) -> (120, 30): up in the world is up on screen
    expect(renderSvg(withEntity(line))).toContain(
      '<path d="M100,50L120,30" stroke="#ffffff" stroke-width="1" fill="none"/>',
    );
  });

  it("scales a circle's radius by the zoom (one path: two half arcs)", () => {
    const c: Entity = { id: "c", type: "circle", layerId: DEFAULT_LAYER_ID, c: [0, 0], r: 5 };
    expect(renderSvg(withEntity(c))).toContain('d="M90,50a10,10 0 1,0 20,0a10,10 0 1,0 -20,0"');
  });

  it("closes closed polylines and leaves open ones open", () => {
    const pl = (closed: boolean): Entity => ({
      id: "p",
      type: "polyline",
      layerId: DEFAULT_LAYER_ID,
      closed,
      pts: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    });
    expect(renderSvg(withEntity(pl(true)))).toContain('d="M100,50L120,50L120,30Z"');
    expect(renderSvg(withEntity(pl(false)))).toContain('d="M100,50L120,50L120,30"');
  });

  it("fills a wide polyline under its centreline, in its colour (Step 25)", () => {
    const wide: Entity = {
      id: "w",
      type: "polyline",
      layerId: DEFAULT_LAYER_ID,
      closed: false,
      pts: [
        [0, 0],
        [10, 0],
      ],
      widths: [
        [2, 2],
        [2, 2],
      ],
    };
    const svg = renderSvg(withEntity(wide));
    expect(svg).toContain('<path d="M100,48L120,48L120,52L100,52Z" fill="#ffffff" stroke="none"/>');
    expect(svg.indexOf('fill="#ffffff" stroke="none"')).toBeLessThan(
      svg.indexOf('d="M100,50L120,50"'),
    );
  });

  it("highlights selected entities", () => {
    expect(renderSvg(withEntity(line, { selected: true }))).toContain(
      `stroke="${COLORS.selected}"`,
    );
  });

  it("draws ghosts dashed, in the ghost colour", () => {
    const svg = renderSvg({ ...base, ghosts: [[seg([0, 0], [10, 10])]] });
    expect(svg).toContain(`stroke="${COLORS.ghost}"`);
    expect(svg).toContain('stroke-dasharray="4 3"');
  });

  it("draws window boxes solid blue and crossing boxes dashed green", () => {
    const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    const window = renderSvg({ ...base, box: { ...box, mode: "window" } });
    expect(window).toContain(`stroke="${COLORS.selected}"`);
    expect(window).not.toContain("stroke-dasharray");
    const crossing = renderSvg({ ...base, box: { ...box, mode: "crossing" } });
    expect(crossing).toContain(`stroke="${COLORS.crossing}"`);
    expect(crossing).toContain('stroke-dasharray="5 3"');
  });

  it("draws a different marker for every snap kind, quadrant included", () => {
    const kinds: SnapKind[] = [
      "endpoint",
      "midpoint",
      "center",
      "quadrant",
      "intersection",
      "grid",
    ];
    const markers = kinds.map((kind) => renderSvg({ ...base, snap: { point: [0, 0], kind } }));
    expect(new Set(markers).size).toBe(kinds.length);
    expect(markers[3]).toContain('d="M100,44L106,50L100,56L94,50Z"'); // the quadrant diamond
  });

  it("draws grid lines only when a spacing is given, major lines brighter", () => {
    expect(renderSvg(base)).not.toContain(COLORS.grid);
    const svg = renderSvg({ ...base, gridSpacing: 10 });
    expect(svg).toContain(COLORS.grid);
    expect(svg).toContain(`M100,0V100`); // world x = 0: a major line
    expect(svg).toContain(COLORS.gridMajor);
  });

  it("escapes text even where the scene should already have made it safe", () => {
    const evil = 'red" onload="alert(1)';
    const svg = renderSvg(withEntity(line, { color: evil }));
    expect(svg).toContain("red&quot; onload=&quot;alert(1)");
    expect(svg).not.toContain('onload="alert(1)"');
  });

  it("a wall far bigger than the screen is drawn with screen-sized numbers", () => {
    const near: Camera = { ...createCamera(1600, 1000), zoom: 1000, cx: 25_000.37, cy: 0 };
    const wall: Entity = { ...line, a: [0, 0], b: [50_000, 0] };
    const svg = renderSvg({ ...withEntity(wall), camera: near });
    expect(svg).toContain(`d="M${-CLIP_MARGIN_PX},500L${1600 + CLIP_MARGIN_PX},500"`);
  });

  it("SvgRenderer implements the port: render stores the frame, dispose clears it", () => {
    const r = new SvgRenderer();
    r.render(withEntity(line));
    expect(r.last).toContain("<path");
    r.dispose();
    expect(r.last).toBe("");
  });
});

describe("renderSvg: end to end with the editor", () => {
  it("draws what the user drew, one path per entity", () => {
    const editor = new Editor({ engine: createTestEngine(), gridSize: 0 });
    editor.engine.execute(createLine({ a: [0, 0], b: [20, 0] }));
    editor.engine.execute(createCircle({ c: [0, 0], r: 5 }));
    editor.engine.execute(createRectangle({ a: [-10, -10], b: [-5, -5] }));
    const svg = renderSvg(buildScene(sceneInput(editor, cam)));
    expect(svg.match(new RegExp(`<path d="[^"]*" stroke="${COLORS.ink}"`, "g"))).toHaveLength(3);
    expect(svg).toContain('d="M80,70L90,70L90,60L80,60Z"'); // the rectangle, closed
  });
});

const arbCamera: fc.Arbitrary<Camera> = fc.record({
  cx: fc.double({ min: -600, max: 600, noNaN: true }),
  cy: fc.double({ min: -600, max: 600, noNaN: true }),
  zoom: fc.double({ min: 1e-3, max: 1e5, noNaN: true }),
  width: fc.integer({ min: 50, max: 1000 }),
  height: fc.integer({ min: 50, max: 1000 }),
});

const tracked = () => {
  const { engine } = freshEngine();
  const index = new SpatialIndex();
  index.rebuild(engine.doc);
  engine.subscribe(({ record, doc }) => index.applyCommit(record, doc));
  const input = (camera: Camera, selection: readonly string[] = []) => ({
    doc: engine.doc,
    registry: defaultRegistry,
    index,
    selection,
    preview: NO_PREVIEW,
    snap: null,
    camera,
    gridSize: 10,
  });
  return { engine, input };
};

describe("renderSvg: properties", () => {
  it("one element per entity the screen helpers draw, and every number stays near the screen", () => {
    fc.assert(
      fc.property(arbActions, arbCamera, (actions, camera) => {
        const { engine, input } = tracked();
        for (const a of actions) runAction(engine, a);
        const scene = buildScene(input(camera));
        const svg = renderSvg(scene);
        const drawn = scene.entities.filter((e) => toScreen(camera, e.primitives).length > 0);
        const paths = svg.match(new RegExp(`<path d="[^"]*" stroke="${COLORS.ink}"`, "g")) ?? [];
        expect(paths.length).toBe(drawn.length);
        // whatever the zoom (up to 1e5 px per unit here), no coordinate is far off screen: the
        // biggest legal number is a native circle's diameter
        const limit = 2 * 4096 + Math.max(camera.width, camera.height) + 2 * CLIP_MARGIN_PX;
        const numbers = svg.replace(/#[0-9a-f]{6}/g, "").match(/-?\d+(\.\d+)?(e[+-]?\d+)?/g);
        for (const num of numbers ?? [])
          expect(Math.abs(Number(num))).toBeLessThanOrEqual(Math.max(limit, 1e4));
      }),
      { numRuns: 300 },
    );
  });

  it("SvgRenderer's cached output is byte-for-byte renderSvg's, frame after frame", () => {
    const arbStep = fc.oneof(
      fc.record({ k: fc.constant("act" as const), actions: arbActions }),
      fc.record({ k: fc.constant("camera" as const), camera: arbCamera }),
      fc.record({ k: fc.constant("select" as const), n: fc.nat() }),
      fc.record({ k: fc.constant("same" as const) }),
      fc.record({ k: fc.constant("grid" as const), size: fc.constantFrom(0, 1, 10, 25) }),
    );
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 10 }), (steps) => {
        let gridSize = 10;
        const { engine, input } = tracked();
        const builder = new SceneBuilder();
        const renderer = new SvgRenderer();
        let camera: Camera = { cx: 0, cy: 0, zoom: 0.5, width: 400, height: 300 };
        let selection: readonly string[] = [];
        for (const s of steps) {
          if (s.k === "act") for (const a of s.actions) runAction(engine, a);
          if (s.k === "camera") camera = s.camera;
          if (s.k === "grid") gridSize = s.size;
          if (s.k === "select") {
            const ids = [...engine.doc.entities.ids()];
            selection = ids.length ? [ids[s.n % ids.length] as string] : [];
          }
          const scene = builder.build({ ...input(camera, selection), gridSize });
          renderer.render(scene);
          expect(renderer.last).toBe(renderSvg(scene));
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("renderSvg: grips and hover (Step 23)", () => {
  it("grips are GRIPSIZE squares at their screen points; hover is a thick path", () => {
    const svg = renderSvg({
      ...base,
      grips: [{ point: [0, 0], color: "#ff0000" }],
      gripSize: 4,
      hover: [{ kind: "segment", a: [0, 0], b: [10, 0] }],
    });
    expect(svg).toContain('<rect x="96" y="46" width="8" height="8"');
    expect(svg).toContain('stroke-width="3"');
    expect(svg).toContain('fill="#ff0000"');
  });
  it("a crossing lasso is a dashed polygon", () => {
    const svg = renderSvg({
      ...base,
      lasso: {
        pts: [
          [0, 0],
          [10, 0],
          [0, 10],
        ],
        mode: "crossing",
      },
    });
    expect(svg).toMatch(/<polygon points="100,50 120,50 100,30"[^>]*stroke-dasharray/);
  });
});
