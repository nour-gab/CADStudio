import {
  DEFAULT_LAYER_ID,
  type Drawing,
  type Entity,
  type EntityRegistry,
} from "@cadweb/doc-model";
import { add, mirror, rotate, type Vec2 } from "@cadweb/geometry";
import { type Op, OpError } from "@cadweb/ops";
import type { IdGenerator } from "./ports";

export type CommandContext = { registry: EntityRegistry; ids: IdGenerator };

/**
 * A Command is a user INTENT ("move these 3 things by (10, 5)"), described as data plus a pure
 * builder that expands it into primitive ops for the current drawing. The tool, the CLI, the YAML
 * pane and the agent all go through commands, so there is exactly one place where intent becomes change.
 */
export interface Command<A = unknown> {
  readonly name: string;
  readonly args: A;
  build(doc: Drawing, ctx: CommandContext): Op[];
}

const requireEntity = (doc: Drawing, id: string): Entity => {
  const e = doc.entities[id];
  if (!e) throw new OpError("NOT_FOUND", `entity ${id}`);
  return e;
};

// ---------- create ----------
export const createLine = (args: { a: Vec2; b: Vec2; layerId?: string }): Command => ({
  name: "line.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "line",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        a: args.a,
        b: args.b,
      },
    },
  ],
});

export const createCircle = (args: { c: Vec2; r: number; layerId?: string }): Command => ({
  name: "circle.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "circle",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        c: args.c,
        r: args.r,
      },
    },
  ],
});

export const createPolyline = (args: {
  pts: Vec2[];
  closed: boolean;
  layerId?: string;
}): Command => ({
  name: "polyline.create",
  args,
  build: (_doc, { ids }) => [
    {
      t: "entity.create",
      entity: {
        id: ids.next(),
        type: "polyline",
        layerId: args.layerId ?? DEFAULT_LAYER_ID,
        pts: args.pts,
        closed: args.closed,
      },
    },
  ],
});

export const createRectangle = (args: {
  origin: Vec2;
  width: number;
  height: number;
}): Command => ({
  name: "rectangle.create",
  args,
  build: (_doc, { ids }) => {
    const [x, y] = args.origin;
    return [
      {
        t: "entity.create",
        entity: {
          id: ids.next(),
          type: "polyline",
          layerId: DEFAULT_LAYER_ID,
          closed: true,
          pts: [
            [x, y],
            [x + args.width, y],
            [x + args.width, y + args.height],
            [x, y + args.height],
          ],
        },
      },
    ];
  },
});

// ---------- transform (rigid motions) ----------
const transformCommand = <A extends { ids: string[] }>(
  name: string,
  args: A,
  f: (a: A) => (p: Vec2) => Vec2,
): Command<A> => ({
  name,
  args,
  build: (doc, { registry }) =>
    args.ids.map((id) => ({
      t: "entity.patch" as const,
      id,
      set: registry.mapPoints(requireEntity(doc, id), f(args)) as Record<string, unknown>,
    })),
});

export const moveEntities = (args: { ids: string[]; delta: Vec2 }) =>
  transformCommand("move", args, (a) => (p) => add(p, a.delta));

export const rotateEntities = (args: { ids: string[]; angle: number; about: Vec2 }) =>
  transformCommand("rotate", args, (a) => (p) => rotate(p, a.angle, a.about));

export const mirrorEntities = (args: { ids: string[]; lineA: Vec2; lineB: Vec2 }) =>
  transformCommand("mirror", args, (a) => (p) => mirror(p, a.lineA, a.lineB));

// ---------- copy / delete ----------
export const copyEntities = (args: { ids: string[]; delta: Vec2 }): Command => ({
  name: "copy",
  args,
  build: (doc, { registry, ids }) =>
    args.ids.map((id) => {
      const source = requireEntity(doc, id);
      const moved = registry.mapPoints(source, (p) => add(p, args.delta));
      return {
        t: "entity.create" as const,
        entity: { ...source, ...moved, id: ids.next() } as Entity,
      };
    }),
});

export const deleteEntities = (args: { ids: string[] }): Command => ({
  name: "delete",
  args,
  build: (doc) =>
    args.ids.map((id) => {
      requireEntity(doc, id); // fail early with NOT_FOUND instead of half-deleting
      return { t: "entity.delete" as const, id };
    }),
});
