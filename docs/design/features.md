# Feature scope

2D only. Out of scope: 3D modelling, rendering, BIM, simulation.

## At a glance

Most of the work is shared by every discipline. Disciplines differ mainly in symbols and a few commands.

```mermaid
mindmap
  root((2D CAD for<br/>engineering<br/>students))
    Shared core
      Draw
      Modify
      Precision
      Layers & properties
      Annotation
      Blocks
      Layouts & PDF
      DXF
    Mechanical & industrial
      Centre lines
      Tolerances & GD&T
      Sections & details
      Standard parts
      ISO / ANSI sheets
    Architecture
      Walls
      Doors & windows
      Rooms & areas
      Stairs & grids
    Civil
      Survey coordinates
      Bearings & traverse
      Stationing
      Contours
      External references
    Others
      Electrical symbols
      Hydraulics & pneumatics
```

## Shared core

| Area | M1 (tutorial) | M2 | M3 |
|---|---|---|---|
| **Draw** | line, circle, rectangle, polyline | arc, ellipse, bulge polyline, polygon, point, xline, ray, spline | |
| **Modify** | move, copy, rotate, mirror, delete | scale, offset, trim, extend, fillet, chamfer, stretch, array, break, join, explode, lengthen, align | |
| **Precision** | endpoint, midpoint, centre, intersection, grid snaps; typed points | perpendicular, tangent, quadrant, nearest, extension snaps; ortho; polar and snap tracking | |
| **Organise** | layers in the model | layer panel (on/off, freeze, lock, colour, linetype, weight), properties, match properties | |
| **Inquiry** | | distance, area, perimeter, list, id | |
| **Files** | | local save/open, DXF | PDF |
| **Annotate** | | | text, multi-line text, styles, associative dimensions, leaders, tables, hatch |
| **Reuse** | | | blocks, attributes |
| **Output** | | | layouts, scaled viewports, title blocks, annotation scale, plot to PDF |

## Discipline packs (M4)

| Discipline | Features |
|---|---|
| **Mechanical** | centre lines and marks; hidden/phantom linetypes; projection aids; section and detail views; tolerances and fits; GD&T frames and datums; surface finish and welding symbols; threads; standard parts library; ISO/ANSI sheets; BOM table with balloons |
| **Industrial** | plant layout, flow-process and P&ID symbol libraries |
| **Architecture** | walls with joint cleanup; parametric doors and windows that cut walls; rooms with areas; stairs; grids and bubbles; feet-and-inches units; furniture library |
| **Civil** | survey coordinates; bearings and distances; traverse closure; stationing; plan and profile basics; contours; external references |
| **Others** | electrical, electronics, hydraulics and pneumatics symbol libraries |

## Cheap features that help learning

- Command history showing the typed equivalent of every click.
- Help generated from the command registry.
- **Exercise mode:** load an exercise and check your drawing with the same checkers the agent's eval suite uses ([agent-and-rl.md](agent-and-rl.md)).
