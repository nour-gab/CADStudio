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
  {
    id: "architecture/wall-layer",
    discipline: "architecture",
    difficulty: 2,
    split: "train",
    start: "",
    instruction:
      "Create a layer A-WALL in red (colour 1) with a 0.50 mm lineweight, make it current, and draw the wall line from 0,0 to 5000,0 on it.",
    checker: "props",
    params: {
      layers: [
        {
          name: "A-WALL",
          color: 1,
          lineweight: 50,
        },
      ],
      current: "A-WALL",
      entities: [
        {
          shape: {
            type: "line",
            a: [0, 0],
            b: [5000, 0],
          },
          layer: "A-WALL",
        },
      ],
    },
    tolerance: 0.001,
    solution: "-LAYER M A-WALL C 1  LW 0.5  \nLINE 0,0 5000,0 \n",
  },
  {
    id: "mechanical/load-centre-linetype",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "",
    instruction: "Load the CENTER linetype so centre lines can be drawn.",
    checker: "props",
    params: {
      linetypes: ["CENTER"],
    },
    tolerance: 0.001,
    solution: "LINETYPE L CENTER \n",
  },
  {
    id: "mechanical/hidden-edge",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINETYPE L HIDDEN \n-LAYER N HIDDEN \nLINE 0,10 100,10 \n",
    instruction:
      "The line from 0,10 to 100,10 is a hidden edge: give it the HIDDEN linetype and put it on layer HIDDEN.",
    checker: "props",
    params: {
      entities: [
        {
          shape: {
            type: "line",
            a: [0, 10],
            b: [100, 10],
          },
          layer: "HIDDEN",
          linetype: "HIDDEN",
        },
      ],
    },
    tolerance: 0.001,
    solution: "CHPROP 50,10  LT HIDDEN LA HIDDEN \n",
  },
  {
    id: "architecture/match-wall",
    discipline: "architecture",
    difficulty: 2,
    split: "heldout",
    start: "-LAYER M A-WALL C 1  \nLINE 0,0 1000,0 \n-LAYER S 0 \nLINE 0,500 1000,500 \n",
    instruction:
      "The second wall (0,500 to 1000,500) was drawn on the wrong layer: give it the same properties as the first wall (0,0 to 1000,0).",
    checker: "props",
    params: {
      entities: [
        {
          shape: {
            type: "line",
            a: [0, 500],
            b: [1000, 500],
          },
          layer: "A-WALL",
          color: "bylayer",
        },
      ],
    },
    tolerance: 0.001,
    solution: "MATCHPROP 0,0 0,500 \n",
  },
  {
    id: "civil/hide-annotation",
    discipline: "civil",
    difficulty: 1,
    split: "train",
    start:
      "-LAYER M C-ROAD \nLINE 0,0 100,0 \n-LAYER M C-ANNO \nLINE 0,10 100,10 \n-LAYER S C-ROAD \n",
    instruction:
      "Turn off the annotation layer (the one holding the line from 0,10 to 100,10) by picking that line.",
    checker: "props",
    params: {
      layers: [
        {
          name: "C-ANNO",
          visible: false,
        },
        {
          name: "C-ROAD",
          visible: true,
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYOFF 0,10 \n",
  },
  {
    id: "general/all-layers-on",
    discipline: "general",
    difficulty: 1,
    split: "train",
    start: "-LAYER N A,B OFF A,B \n",
    instruction: "Turn every layer back on.",
    checker: "props",
    params: {
      layers: [
        {
          name: "A",
          visible: true,
        },
        {
          name: "B",
          visible: true,
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYON\n",
  },
  {
    id: "industrial/freeze-fixtures",
    discipline: "industrial",
    difficulty: 1,
    split: "train",
    start:
      "-LAYER M I-MACH \nLINE 0,0 100,0 \n-LAYER M I-FIXT \nLINE 0,10 100,10 \n-LAYER S I-MACH \n",
    instruction:
      "Freeze the fixtures layer (it holds the line from 0,10 to 100,10) by picking that line.",
    checker: "props",
    params: {
      layers: [
        {
          name: "I-FIXT",
          frozen: true,
        },
        {
          name: "I-MACH",
          frozen: false,
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYFRZ 0,10 \n",
  },
  {
    id: "general/thaw-all",
    discipline: "general",
    difficulty: 1,
    split: "heldout",
    start: "-LAYER N A,B F A,B \n",
    instruction: "Thaw every layer.",
    checker: "props",
    params: {
      layers: [
        {
          name: "A",
          frozen: false,
        },
        {
          name: "B",
          frozen: false,
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYTHW\n",
  },
  {
    id: "electrical/isolate-wiring",
    discipline: "electrical",
    difficulty: 2,
    split: "train",
    start:
      "-LAYER M A-WALL \nLINE 0,0 1000,0 \n-LAYER M E-LITE \nCIRCLE 500,500 50\n-LAYER M E-WIRE \nLINE 0,100 1000,100 \n-LAYER S 0 \n",
    instruction:
      "Isolate the wiring layer (it holds the line from 0,100 to 1000,100) so only it stays on.",
    checker: "props",
    params: {
      layers: [
        {
          name: "E-WIRE",
          visible: true,
        },
        {
          name: "E-LITE",
          visible: false,
        },
        {
          name: "A-WALL",
          visible: false,
        },
      ],
      current: "E-WIRE",
    },
    tolerance: 0.001,
    solution: "LAYISO 0,100 \n",
  },
  {
    id: "electrical/unisolate",
    discipline: "electrical",
    difficulty: 1,
    split: "heldout",
    start:
      "-LAYER M A-WALL \nLINE 0,0 1000,0 \n-LAYER M E-WIRE \nLINE 0,100 1000,100 \nLAYISO 0,100 \n",
    instruction: "Bring back the layers that were hidden by isolating the wiring layer.",
    checker: "props",
    params: {
      layers: [
        {
          name: "A-WALL",
          visible: true,
        },
        {
          name: "E-WIRE",
          visible: true,
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYUNISO\n",
  },
  {
    id: "architecture/door-to-current",
    discipline: "architecture",
    difficulty: 1,
    split: "train",
    start: "CIRCLE 0,0 450\n-LAYER M A-DOOR \n",
    instruction:
      "The door swing (the circle at 0,0, radius 450) is on layer 0: move it to the current layer.",
    checker: "props",
    params: {
      entities: [
        {
          shape: {
            type: "circle",
            c: [0, 0],
            r: 450,
          },
          layer: "A-DOOR",
        },
      ],
    },
    tolerance: 0.001,
    solution: "LAYCUR 450,0 \n",
  },
  {
    id: "civil/current-from-object",
    discipline: "civil",
    difficulty: 1,
    split: "train",
    start: "-LAYER M C-TOPO \nLINE 0,0 100,50 \n-LAYER S 0 \n",
    instruction:
      "Make the layer of the line from 0,0 to 100,50 the current layer, by picking the line.",
    checker: "props",
    params: {
      current: "C-TOPO",
    },
    tolerance: 0.001,
    solution: "LAYMCUR 0,0\n",
  },
  {
    id: "mechanical/stretch-corner",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINE 0,0 100,0 100,50 \n",
    instruction:
      "The bracket's two edges meet at 100,0. Move that corner to 120,0 so both edges follow it; the other ends stay.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [120, 0] },
        { type: "line", a: [120, 0], b: [100, 50] },
      ],
    },
    tolerance: 0.001,
    solution: "GRIP W -1,-1 101,51  100,0 120,0\n",
  },
  {
    id: "architecture/erase-columns",
    discipline: "architecture",
    difficulty: 2,
    split: "train",
    start:
      "-LAYER M A-COLS \nCIRCLE 0,0 150\nCIRCLE 3000,0 150\n-LAYER S 0 \nCIRCLE 1500,1500 150\nLINE 0,0 3000,0 \n",
    instruction: "Erase every column (the circles on layer A-COLS) and nothing else.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [1500, 1500], r: 150 },
        { type: "line", a: [0, 0], b: [3000, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "QSELECT C LA  A-COLS   ERASE\n",
  },
  {
    id: "civil/erase-similar-trees",
    discipline: "civil",
    difficulty: 2,
    split: "train",
    start:
      "-LAYER M C-TREE \nCIRCLE 0,0 2\nCIRCLE 10,0 2\nCIRCLE 20,0 2\n-LAYER S 0 \nCIRCLE 30,0 2\nLINE 0,0 30,0 \n",
    instruction:
      "The circles on layer C-TREE are trees to be felled: erase all of them, keeping the circle on layer 0 and the line.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [30, 0], r: 2 },
        { type: "line", a: [0, 0], b: [30, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "SELECTSIMILAR 0,2  ERASE\n",
  },
  {
    id: "mechanical/belt-tangent",
    discipline: "mechanical",
    difficulty: 3,
    split: "train",
    start: "CIRCLE 0,0 50\nCIRCLE 200,0 30\n",
    instruction:
      "Draw the upper straight run of a belt over the two pulleys: one line tangent to both circles, above them, ending at the tangent points.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [0, 0], r: 50 },
        { type: "circle", c: [200, 0], r: 30 },
        { type: "line", a: [5, 49.749371855331], b: [203, 29.8496231131986] },
      ],
    },
    tolerance: 0.001,
    solution: "LINE TAN 0,49 TAN 200,29.5 \n",
  },
  {
    id: "mechanical/hole-from-corner",
    discipline: "mechanical",
    difficulty: 2,
    split: "heldout",
    start: "RECTANG 1234.5,678.25 @400,250\n",
    instruction:
      "Drill a hole of radius 20 whose centre is 80 to the right of and 60 above the plate's lower-left corner.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [1234.5, 678.25],
            [1634.5, 678.25],
            [1634.5, 928.25],
            [1234.5, 928.25],
          ],
        },
        { type: "circle", c: [1314.5, 738.25], r: 20 },
      ],
    },
    tolerance: 0.001,
    solution: "CIRCLE FROM END 1235,679 @80,60 20\n",
  },
  {
    id: "mechanical/slot-end-arc",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINE 0,20 100,20 \nLINE 0,-20 100,-20 \n",
    instruction:
      "Close the right end of the slot with a semicircular arc from 100,20 to 100,-20 that bulges to the right.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 20], b: [100, 20] },
        { type: "line", a: [0, -20], b: [100, -20] },
        { type: "arc", c: [100, 0], r: 20, from: [100, -20], to: [100, 20] },
      ],
    },
    tolerance: 0.001,
    solution: "ARC 100,20 120,0 100,-20\n",
  },
  {
    id: "civil/road-curve",
    discipline: "civil",
    difficulty: 3,
    split: "heldout",
    start: "LINE 0,0 100,0 \n",
    instruction:
      "The road's straight ends at 100,0. Continue it with a curve tangent to the straight that ends at 150,50.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [100, 0] },
        { type: "arc", c: [100, 50], r: 50, from: [100, 0], to: [150, 50] },
      ],
    },
    tolerance: 0.001,
    solution: "ARC  150,50\n",
  },
  {
    id: "mechanical/corner-round-ttr",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINE 0,0 100,0 \nLINE 0,0 0,100 \n",
    instruction: "Draw a circle of radius 8 tangent to both edges, in the corner between them.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [100, 0] },
        { type: "line", a: [0, 0], b: [0, 100] },
        { type: "circle", c: [8, 8], r: 8 },
      ],
    },
    tolerance: 0.001,
    solution: "CIRCLE T 10,0 0,10 8\n",
  },
  {
    id: "civil/kerb-return",
    discipline: "civil",
    difficulty: 3,
    split: "train",
    start: "",
    instruction:
      "Draw the kerb as ONE polyline 0.2 wide: straight from 0,0 to 50,0, then a curve tangent to it ending at 60,10, then straight to 60,50.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: false,
          pts: [
            [0, 0],
            [50, 0],
            [60, 10],
            [60, 50],
          ],
          bulges: [0, 0.41421356237309503, 0, 0],
          widths: [
            [0.2, 0.2],
            [0.2, 0.2],
            [0.2, 0.2],
            [0, 0],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "PLINE 0,0 W 0.2 0.2 50,0 A 60,10 L 60,50 \n",
  },
  {
    id: "mechanical/rounded-plate",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "",
    instruction: "Draw a 100 by 60 plate from 0,0 with every corner rounded to radius 5.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 5],
            [5, 0],
            [95, 0],
            [100, 5],
            [100, 55],
            [95, 60],
            [5, 60],
            [0, 55],
          ],
          bulges: [
            0.41421356237309503, 0, 0.41421356237309503, 0, 0.41421356237309503, 0,
            0.41421356237309503, 0,
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "RECTANG F 5 0,0 100,60\n",
  },
  {
    id: "mechanical/hex-nut",
    discipline: "mechanical",
    difficulty: 2,
    split: "heldout",
    start: "CIRCLE 0,0 10\n",
    instruction:
      "Draw the hexagon of a nut around the bolt circle: six sides, circumscribed about the circle (each side touches it), bottom side horizontal.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [0, 0], r: 10 },
        {
          type: "polyline",
          closed: true,
          pts: [
            [5.773502691896, -10],
            [11.547005383793, 0],
            [5.773502691896, 10],
            [-5.773502691896, 10],
            [-11.547005383793, 0],
            [-5.773502691896, -10],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "POLYGON 6 0,0 C 10\n",
  },
  {
    id: "architecture/elliptical-table",
    discipline: "architecture",
    difficulty: 2,
    split: "train",
    start: "",
    instruction: "Draw an elliptical table top centred at 0,0, 1200 long along x and 800 wide.",
    checker: "shapes",
    params: {
      shapes: [{ type: "ellipse", c: [0, 0], major: [600, 0], ratio: 0.6666666666666666 }],
    },
    tolerance: 0.001,
    solution: "ELLIPSE C 0,0 600,0 400\n",
  },
  {
    id: "electrical/solder-pads",
    discipline: "electrical",
    difficulty: 2,
    split: "train",
    start: "",
    instruction:
      "Place two solder pads (filled rings, inside diameter 1, outside diameter 3) centred at 0,0 and 10,0.",
    checker: "shapes",
    params: {
      shapes: [0, 10].map((x) => ({
        type: "polyline",
        closed: true,
        pts: [
          [x - 1, 0],
          [x + 1, 0],
        ],
        bulges: [1, 1],
        widths: [
          [1, 1],
          [1, 1],
        ],
      })),
    },
    tolerance: 0.001,
    solution: "DONUT 1 3 0,0 10,0 \n",
  },
  {
    id: "civil/setting-out-points",
    discipline: "civil",
    difficulty: 1,
    split: "train",
    start: "",
    instruction:
      "Mark the survey stations at 0,0, 25,0 and 25,18 as point objects, shown as a cross in a circle (point style 35) 1 unit across.",
    checker: "props",
    params: {
      vars: { PDMODE: 35, PDSIZE: 1 },
      entities: [
        { shape: { type: "point", p: [0, 0] } },
        { shape: { type: "point", p: [25, 0] } },
        { shape: { type: "point", p: [25, 18] } },
      ],
    },
    tolerance: 0.001,
    solution: "PTYPE 35 A 1\nPOINT 0,0\nPOINT 25,0\nPOINT 25,18\n",
  },
  {
    id: "mechanical/projection-lines",
    discipline: "mechanical",
    difficulty: 3,
    split: "train",
    start: "RECTANG 0,0 40,20\n",
    instruction:
      "The front view is the rectangle from 0,0 to 40,20. Project its top and bottom edges to the right with horizontal construction lines, and draw the 45° mitre line through 60,0 for the third view.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [40, 0],
            [40, 20],
            [0, 20],
          ],
        },
        { type: "xline", base: [0, 20], dir: [1, 0] },
        { type: "xline", base: [0, 0], dir: [1, 0] },
        { type: "xline", base: [60, 0], dir: [1, 1] },
      ],
    },
    tolerance: 0.001,
    solution: "XLINE H 0,20 0,0 \nXLINE A 45 60,0 \n",
  },
  {
    id: "architecture/wall-guides",
    discipline: "architecture",
    difficulty: 2,
    split: "heldout",
    start: "LINE 0,0 100,30 \n",
    instruction:
      "The line from 0,0 to 100,30 is a wall's centreline. Draw construction lines parallel to it, 150 away on both sides, for the wall faces.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [100, 30] },
        ...[1, -1].map((k) => {
          const n = [(-30 / Math.hypot(100, 30)) * 150 * k, (100 / Math.hypot(100, 30)) * 150 * k];
          return { type: "xline", base: n, dir: [100, 30] };
        }),
      ],
    },
    tolerance: 0.001,
    solution: "XLINE O 150 50,15 0,100 50,15 0,-100 \n",
  },
  {
    id: "civil/sight-lines",
    discipline: "civil",
    difficulty: 1,
    split: "train",
    start: "",
    instruction:
      "From the observer at 0,0, draw sight lines (rays) through the corners of a building at 30,10 and 30,-10.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "ray", base: [0, 0], dir: [3, 1] },
        { type: "ray", base: [0, 0], dir: [3, -1] },
      ],
    },
    tolerance: 0.001,
    solution: "RAY 0,0 30,10 30,-10 \n",
  },
  {
    id: "mechanical/slot-trim",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINE 0,0 50,0 \nLINE 0,10 50,10 \nCIRCLE 10,5 5\nCIRCLE 40,5 5\n",
    instruction:
      "Trim the construction into a slot outline: keep the outer halves of both circles and only the parts of the two lines between them.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [10, 0], b: [40, 0] },
        { type: "line", a: [10, 10], b: [40, 10] },
        { type: "arc", c: [10, 5], r: 5, from: [10, 10], to: [10, 0] },
        { type: "arc", c: [40, 5], r: 5, from: [40, 0], to: [40, 10] },
      ],
    },
    tolerance: 0.001,
    solution: "TRIM 15,5 35,5 2,0 48,0 2,10 48,10 \n",
  },
  {
    id: "architecture/wall-offset",
    discipline: "architecture",
    difficulty: 1,
    split: "heldout",
    start: "RECTANG 0,0 400,300\n",
    instruction:
      "The rectangle is the inner face of a room's walls. Offset it 20 outward to draw the outer face.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [400, 0],
            [400, 300],
            [0, 300],
          ],
        },
        {
          type: "polyline",
          closed: true,
          pts: [
            [-20, -20],
            [420, -20],
            [420, 320],
            [-20, 320],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "OFFSET 20 200,0 200,-50 \n",
  },
  {
    id: "mechanical/ribs-extend",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 100,0 100,50 \nLINE 0,10 60,10 \nLINE 0,25 60,25 \nLINE 0,40 60,40 \n",
    instruction: "Extend the three ribs so they meet the plate edge at x = 100.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [100, 0], b: [100, 50] },
        { type: "line", a: [0, 10], b: [100, 10] },
        { type: "line", a: [0, 25], b: [100, 25] },
        { type: "line", a: [0, 40], b: [100, 40] },
      ],
    },
    tolerance: 0.001,
    solution: "EXTEND 60,10 60,25 60,40 \n",
  },
  {
    id: "mechanical/bracket-fillet",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "LINE 0,0 60,0 \nLINE 0,0 0,40 \n",
    instruction:
      "Round the bracket's inside corner, where the two edges meet, with a radius 10 fillet.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [10, 0], b: [60, 0] },
        { type: "line", a: [0, 10], b: [0, 40] },
        { type: "arc", c: [10, 10], r: 10, from: [0, 10], to: [10, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "FILLET R 10 30,0 0,20\n",
  },
  {
    id: "mechanical/plate-chamfer",
    discipline: "mechanical",
    difficulty: 2,
    split: "heldout",
    start: "RECTANG 0,0 80,50\n",
    instruction: "Break all four corners of the plate with 5 x 5 chamfers.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 5],
            [5, 0],
            [75, 0],
            [80, 5],
            [80, 45],
            [75, 50],
            [5, 50],
            [0, 45],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "CHAMFER D 5 5 P 40,0\n",
  },
  {
    id: "mechanical/hole-row-copy",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "CIRCLE 10,10 3\n",
    instruction:
      "Make a row of five holes like this one, 20 apart along x, starting with this one.",
    checker: "shapes",
    params: {
      shapes: [10, 30, 50, 70, 90].map((x) => ({ type: "circle", c: [x, 10], r: 3 })),
    },
    tolerance: 0.001,
    solution: "COPY 13,10  10,10 A 5 30,10 \n",
  },
  {
    id: "mechanical/bracket-mirror",
    discipline: "mechanical",
    difficulty: 1,
    split: "heldout",
    start: "LINE 0,0 40,0 \nLINE 40,0 40,20 \n",
    instruction: "The bracket is symmetric about the y axis: draw its other half.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [40, 0] },
        { type: "line", a: [40, 0], b: [40, 20] },
        { type: "line", a: [0, 0], b: [-40, 0] },
        { type: "line", a: [-40, 0], b: [-40, 20] },
      ],
    },
    tolerance: 0.001,
    solution: "MIRROR 20,0 40,10  0,0 0,10 \n",
  },
  {
    id: "mechanical/plate-scale",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "RECTANG 0,0 10,5\n",
    instruction: "Scale the plate to twice its size, keeping its lower-left corner where it is.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [20, 0],
            [20, 10],
            [0, 10],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "SCALE 5,0  0,0 2\n",
  },
  {
    id: "mechanical/arm-rotate",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 50,0 \n",
    instruction: "The arm pivots at the origin. Rotate it up by 30 degrees.",
    checker: "shapes",
    params: {
      shapes: [{ type: "line", a: [0, 0], b: [43.301270189, 25] }],
    },
    tolerance: 0.001,
    solution: "ROTATE 25,0  0,0 30\n",
  },
  {
    id: "mechanical/plate-stretch",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "RECTANG 0,0 40,20\n",
    instruction:
      "Make the plate 50 long instead of 40 by stretching its right side 10 to the right.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [50, 0],
            [50, 20],
            [0, 20],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "STRETCH C 45,25 35,-5  0,0 10,0\n",
  },
  {
    id: "mechanical/hole-grid",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "CIRCLE 10,10 2\n",
    instruction:
      "Make a grid of these holes: 3 rows and 4 columns, 15 apart both ways, the given hole at the lower left.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [10, 10], r: 2 },
        { type: "circle", c: [25, 10], r: 2 },
        { type: "circle", c: [40, 10], r: 2 },
        { type: "circle", c: [55, 10], r: 2 },
        { type: "circle", c: [10, 25], r: 2 },
        { type: "circle", c: [25, 25], r: 2 },
        { type: "circle", c: [40, 25], r: 2 },
        { type: "circle", c: [55, 25], r: 2 },
        { type: "circle", c: [10, 40], r: 2 },
        { type: "circle", c: [25, 40], r: 2 },
        { type: "circle", c: [40, 40], r: 2 },
        { type: "circle", c: [55, 40], r: 2 },
      ],
    },
    tolerance: 0.001,
    solution: "ARRAYRECT 12,10  COU 4 3 S 15 15 \n",
  },
  {
    id: "mechanical/flange-bolts",
    discipline: "mechanical",
    difficulty: 2,
    split: "heldout",
    start: "CIRCLE 0,0 30\nCIRCLE 20,0 3\n",
    instruction:
      "Pattern the bolt hole so there are 6 equally spaced holes around the flange centre.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [0, 0], r: 30 },
        { type: "circle", c: [20.0, 0.0], r: 3 },
        { type: "circle", c: [10.0, 17.320508076], r: 3 },
        { type: "circle", c: [-10.0, 17.320508076], r: 3 },
        { type: "circle", c: [-20.0, 0.0], r: 3 },
        { type: "circle", c: [-10.0, -17.320508076], r: 3 },
        { type: "circle", c: [10.0, -17.320508076], r: 3 },
      ],
    },
    tolerance: 0.001,
    solution: "ARRAYPOLAR 23,0  0,0 I 6 \n",
  },
  {
    id: "mechanical/slot-row",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "RECTANG 0,0 4,10\n",
    instruction: "Make a row of 5 of these slots, 10 apart from left edge to left edge.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [4, 0],
            [4, 10],
            [0, 10],
          ],
        },
        {
          type: "polyline",
          closed: true,
          pts: [
            [10, 0],
            [14, 0],
            [14, 10],
            [10, 10],
          ],
        },
        {
          type: "polyline",
          closed: true,
          pts: [
            [20, 0],
            [24, 0],
            [24, 10],
            [20, 10],
          ],
        },
        {
          type: "polyline",
          closed: true,
          pts: [
            [30, 0],
            [34, 0],
            [34, 10],
            [30, 10],
          ],
        },
        {
          type: "polyline",
          closed: true,
          pts: [
            [40, 0],
            [44, 0],
            [44, 10],
            [40, 10],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "ARRAY 0,5  R COU 5 1 S 10 1 \n",
  },
  {
    id: "architecture/fence-posts",
    discipline: "architecture",
    difficulty: 2,
    split: "train",
    start: "PLINE 0,0 100,0 100,50 \nCIRCLE 0,0 2\n",
    instruction:
      "Place a post (the circle) every 25 along the fence line, from its start to its end.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: false,
          pts: [
            [0, 0],
            [100, 0],
            [100, 50],
          ],
        },
        { type: "circle", c: [0, 0], r: 2 },
        { type: "circle", c: [25, 0], r: 2 },
        { type: "circle", c: [50, 0], r: 2 },
        { type: "circle", c: [75, 0], r: 2 },
        { type: "circle", c: [100, 0], r: 2 },
        { type: "circle", c: [100, 25], r: 2 },
        { type: "circle", c: [100, 50], r: 2 },
      ],
    },
    tolerance: 0.001,
    solution: "ARRAYPATH 2,0  50,0 I 25  \n",
  },
  {
    id: "architecture/door-opening",
    discipline: "architecture",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 100,0 \n",
    instruction: "Make a door opening in the wall line from x = 40 to x = 70.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [40, 0] },
        { type: "line", a: [70, 0], b: [100, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "BREAK 50,0 F 40,0 70,0\n",
  },
  {
    id: "mechanical/shaft-split",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 80,0 \n",
    instruction: "Split the shaft's centre line into two lines where the shoulder is, at x = 30.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [30, 0] },
        { type: "line", a: [30, 0], b: [80, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "BREAKATPOINT 10,0 30,0\n",
  },
  {
    id: "mechanical/outline-join",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 40,0 40,20 0,20 C\n",
    instruction: "Join the four lines of the plate outline into one closed polyline.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [40, 0],
            [40, 20],
            [0, 20],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "JOIN ALL \n",
  },
  {
    id: "mechanical/plate-explode",
    discipline: "mechanical",
    difficulty: 1,
    split: "heldout",
    start: "RECTANG 0,0 30,10\n",
    instruction: "Break the rectangle into its four separate edge lines.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [30, 0] },
        { type: "line", a: [30, 0], b: [30, 10] },
        { type: "line", a: [30, 10], b: [0, 10] },
        { type: "line", a: [0, 10], b: [0, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "EXPLODE 15,0 \n",
  },
  {
    id: "mechanical/profile-close",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "PLINE 0,0 40,0 40,20 0,20 \n",
    instruction: "The plate profile is open on its left side. Close it.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [0, 0],
            [40, 0],
            [40, 20],
            [0, 20],
          ],
        },
      ],
    },
    tolerance: 0.001,
    solution: "PEDIT 20,0 C \n",
  },
  {
    id: "mechanical/shaft-lengthen",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 40,0 \n",
    instruction: "The shaft's centre line must be 50 long. Extend it at its right end.",
    checker: "shapes",
    params: { shapes: [{ type: "line", a: [0, 0], b: [50, 0] }] },
    tolerance: 0.001,
    solution: "LENGTHEN T 50 39,0 \n",
  },
  {
    id: "mechanical/plate-align",
    discipline: "mechanical",
    difficulty: 2,
    split: "train",
    start: "RECTANG 0,0 10,5\nLINE 20,20 20,40 \n",
    instruction:
      "Align the plate so its lower-left corner sits on 20,20 and its bottom edge runs up along the line from there, without scaling it.",
    checker: "shapes",
    params: {
      shapes: [
        {
          type: "polyline",
          closed: true,
          pts: [
            [20, 20],
            [20, 30],
            [15, 30],
            [15, 20],
          ],
        },
        { type: "line", a: [20, 20], b: [20, 40] },
      ],
    },
    tolerance: 0.001,
    solution: "ALIGN 5,0  0,0 20,20 10,0 20,30  N\n",
  },
  {
    id: "architecture/beam-divide",
    discipline: "architecture",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 100,0 \n",
    instruction: "Mark the beam line into 5 equal bays with point objects.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [100, 0] },
        { type: "point", p: [20, 0] },
        { type: "point", p: [40, 0] },
        { type: "point", p: [60, 0] },
        { type: "point", p: [80, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "DIVIDE 50,0 5\n",
  },
  {
    id: "architecture/joist-marks",
    discipline: "architecture",
    difficulty: 1,
    split: "heldout",
    start: "LINE 0,0 100,0 \n",
    instruction: "Place a point object every 40 along the beam, measured from its left end.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [100, 0] },
        { type: "point", p: [40, 0] },
        { type: "point", p: [80, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "MEASURE 1,0 40\n",
  },
  {
    id: "mechanical/edge-cleanup",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 50,0 \nLINE 0,0 50,0 \nLINE 25,0 80,0 \n",
    instruction:
      "The bottom edge was drawn twice and in overlapping pieces. Clean it up into one line.",
    checker: "shapes",
    params: { shapes: [{ type: "line", a: [0, 0], b: [80, 0] }] },
    tolerance: 0.001,
    solution: "OVERKILL ALL  \n",
  },
  {
    id: "mechanical/hole-paste",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "CIRCLE 10,10 3\n",
    instruction:
      "Copy the hole to the clipboard and paste a second one centred at 40,10 (the clipboard's base point is the lower-left corner of what was copied).",
    checker: "shapes",
    params: {
      shapes: [
        { type: "circle", c: [10, 10], r: 3 },
        { type: "circle", c: [40, 10], r: 3 },
      ],
    },
    tolerance: 0.001,
    solution: "COPYCLIP 13,10  PASTECLIP 37,7\n",
  },
  {
    id: "mechanical/hole-cut",
    discipline: "mechanical",
    difficulty: 1,
    split: "train",
    start: "LINE 0,0 20,0 \nCIRCLE 50,50 5\n",
    instruction: "The hole is in the wrong place. Cut it and paste it centred at 10,10.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [20, 0] },
        { type: "circle", c: [10, 10], r: 5 },
      ],
    },
    tolerance: 0.001,
    solution: "CUTCLIP 55,50  PASTECLIP 5,5\n",
  },
  {
    id: "architecture/sill-copybase",
    discipline: "architecture",
    difficulty: 2,
    split: "train",
    start: "LINE 0,0 9,0 \n",
    instruction:
      "Copy the window sill with its right end as the base point, and paste a second sill whose right end is at 30,0.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [9, 0] },
        { type: "line", a: [21, 0], b: [30, 0] },
      ],
    },
    tolerance: 0.001,
    solution: "COPYBASE 9,0 5,0  PASTECLIP 30,0\n",
  },
  {
    id: "mechanical/hole-transfer",
    discipline: "mechanical",
    difficulty: 1,
    split: "heldout",
    source: "CIRCLE 25,15 4\nCOPYCLIP 29,15  \n",
    start: "LINE 0,0 50,0 \n",
    instruction:
      "The clipboard holds a hole copied from another drawing. Paste it here at the coordinates it had there.",
    checker: "shapes",
    params: {
      shapes: [
        { type: "line", a: [0, 0], b: [50, 0] },
        { type: "circle", c: [25, 15], r: 4 },
      ],
    },
    tolerance: 0.001,
    solution: "PASTEORIG\n",
  },
].map((t) => TaskSchema.parse(t));
