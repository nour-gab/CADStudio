# ADR 0012: Commands carry the points the user picked

**Status:** accepted · 2026-12-10 · implemented in [Step 11](../11-tools.md#how-this-step-was-built-in-the-repo)

## Context

The tutorial's rectangle tool sent `origin + width/height`, and its move tool sent `delta = destination − base`. Both rebuild the picked point with a floating-point addition, and `x + (y − x)` is not always `y`:

```mermaid
flowchart LR
  P["student snaps the corner<br/>onto (7.684, 0)"] --> D["tool sends delta<br/>7.684 − 0.403"]
  D --> E["engine adds it back<br/>0.403 + 7.281"]
  E --> X["corner at 7.684000000000001<br/>❌ hairline gap"]
```

Measured on a 0.001 grid with |x| ≤ 1000: **34%** of snapped rectangles and **35%** of snapped moves missed the picked point. No exact float offset exists for about one pair in five, so the tool cannot fix this by itself. A gap of one rounding step is invisible on screen, but it breaks everything that asks "do these two points meet?":

| Feature | What a hairline gap breaks |
|---|---|
| M2 trim, extend, fillet, join | corners that should be joined aren't |
| M3 hatch and area | boundary is not closed |
| Eval checkers (agent tasks) | "the beam ends on the column" is false |
| DXF export | other CAD tools see open contours |

## Decision

Commands take the points the user picked, and the engine never derives a picked point by adding an offset to another one:

| Command | Before | After |
|---|---|---|
| `rectangle.create` | `{ origin, width, height }` | `{ a, b }`: opposite corners; corners are `a, (b.x, a.y), b, (a.x, b.y)` |
| `move`, `copy` | `{ ids, delta }` | `{ ids, from, to }`: `from` lands **exactly** on `to` |
| `line.create` | `a` may equal `b` | rejected: `a and b must be different points` |

`move` and `copy` use `anchoredTranslation(from, to)` from `@cadweb/geometry`. Each coordinate equal to the anchor's lands exactly on the target's, so a whole edge through the base point stays on the target line. Every other coordinate moves by `to − from`.

```mermaid
flowchart TB
  subgraph same["one argument shape, three users"]
    T["interactive tool<br/>base click → destination click"]
    A["agent<br/>'put corner A on point B'"]
    C["CLI / command bar<br/>move by (5, 0)"]
  end
  T -->|"from = base, to = click"| M["move { ids, from, to }"]
  A -->|"from = A, to = B: no arithmetic"| M
  C -->|"from = [0,0], to = v"| M
```

## Consequences

| | |
|---|---|
| ✅ | What you snap is what you get, at every scale (property-tested on mm, m and survey grids) |
| ✅ | Each tool prompt maps to one command argument (ADR 0005: "the tool collects the args"), so a human's tool trace and an agent's call log the same command |
| ✅ | The agent no longer does arithmetic to line things up: "move A onto B" is `{ from: A, to: B }`. LLMs are weakest at exactly that addition, at survey coordinates. |
| ✅ | `from [0,0], to v` is bit-identical to the old `delta: v`: no behaviour change for displacements |
| ⚠️ | An agent asked for "a 40 × 20 rectangle at (10, 5)" must add: `b = (50, 25)`. M2's registry may add a dimension form, entered like the command bar's `@40,20`. |
| ⚠️ | Only coordinates equal to the anchor are exact. A part that must touch two targets at once needs constraints (later). |
| ⏳ M2 | `rotate` and `mirror` keep their point arguments (`about`, `lineA`, `lineB`). Points on the pivot or the mirror line should stay exactly fixed too; check this when those tools are built. |
