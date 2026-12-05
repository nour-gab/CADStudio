# ADR 0002: Document model shaped like DXF

**Status:** accepted · 2026-12-05 · M2

## Context

The tutorial's drawing is entities plus layers. Real 2D CAD also needs named tables, block definitions and model/paper spaces. DXF is the open exchange format. Adding these piece by piece would reshape the model several times.

## Decision

```mermaid
classDiagram
  direction LR
  class Drawing {
    id
    schemaVersion
  }
  class Tables {
    layers
    linetypes
    textStyles
    dimStyles
  }
  class Block {
    name
    basePoint
    entities
  }
  class Space {
    model or layout
    entities
    viewports
  }
  class Entity {
    id · type
    layer · colour · linetype · lineWeight
  }
  Drawing *-- Tables
  Drawing *-- "many" Block
  Drawing *-- "1 model + n layouts" Space
  Space o-- Entity
  Block o-- Entity
  Entity ..> Tables : by name or "by layer"
```

- Our own ids and Zod schemas, DXF's structure.
- Table and block changes are operations too (`layer.create`, `block.define`…) with inverses.
- Every entity type keeps its registry entry, as in the tutorial.

## Consequences

- DXF import/export becomes mostly a mapping.
- Tutorial code stays valid; M2 adds fields and op kinds, and a migration upgrades old documents using `schemaVersion`.
