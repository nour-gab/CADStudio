import { type Task, TaskSchema } from "./task";

/**
 * One task per command that ships (CLAUDE.md, from M2). Validated by the schema at load, so a
 * malformed task fails every test at once. `.scr` text: each space or line end is Enter.
 */
export const TASKS: readonly Task[] = [
  {
    id: "general/line-segment",
    discipline: "general",
    difficulty: 1,
    split: "train",
    start: "",
    instruction: "Draw a line from 0,0 to 120,50.",
    checker: "shapes",
    params: { shapes: [{ type: "line", a: [0, 0], b: [120, 50] }] },
    tolerance: 0.001,
    solution: "LINE 0,0 120,50 \n",
  },
  {
    id: "mechanical/bore-circle",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "",
    instruction: "Draw a 40 mm diameter bore centred at 50,50.",
    checker: "shapes",
    params: { shapes: [{ type: "circle", c: [50, 50], r: 20 }] },
    tolerance: 0.001,
    solution: "CIRCLE 50,50 D 40\n",
  },
  {
    id: "architecture/room-outline",
    discipline: "architecture",
    difficulty: 1,
    split: "train",
    start: "",
    instruction:
      "Draw a 4000 × 3000 room outline as a rectangle with its lower-left corner at 0,0.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [4000, 0],
            [4000, 3000],
            [0, 3000],
          ],
        },
      ],
    },
    tolerance: 0.01,
    solution: "RECTANG 0,0 @4000,3000\n",
  },
  {
    id: "civil/road-centreline",
    discipline: "civil",
    difficulty: 2,
    split: "heldout",
    start: "",
    instruction: "Draw a road centreline as one polyline through 0,0, 100,0, 150,50 and 250,50.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: false,
          pts: [
            [0, 0],
            [100, 0],
            [150, 50],
            [250, 50],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "PLINE 0,0 100,0 @50,50 @100,0 \n",
  },
  {
    id: "mechanical/move-hole",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "CIRCLE 0,0 5\n",
    instruction: "Move the hole so that its centre is at 30,-15.",
    checker: "shapes",
    params: { shapes: [{ type: "circle", c: [30, -15], r: 5 }] },
    tolerance: 0.001,
    solution: "MOVE 5,0 \n0,0 30,-15\n", // pick the hole by a point on it, Enter, base, destination
  },
  {
    id: "general/erase-construction-line",
    discipline: "general",
    difficulty: 1,
    split: "heldout",
    start: "LINE -50,0 50,0 \nCIRCLE 0,0 25\n",
    instruction: "Erase the construction line, keep the circle.",
    checker: "shapes",
    params: { shapes: [{ type: "circle", c: [0, 0], r: 25 }] },
    tolerance: 0.001,
    solution: "ERASE 0,0 \n", // 0,0 is on the line, not on the circle
  },
].map((t) => TaskSchema.parse(t));
