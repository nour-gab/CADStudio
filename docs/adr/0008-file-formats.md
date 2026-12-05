# ADR 0008: DXF first, DWG is a licensing decision

**Status:** accepted · 2026-12-05 · M2

## Decision

```mermaid
flowchart LR
  dxf["DXF<br/>open, documented"] -->|M2| ok["@cadweb/dxf<br/>read + write"]
  pdf[PDF] -->|M3| ok2[plot from layouts]
  dwg["DWG<br/>proprietary"] -->|deferred| choice{"LibreDWG (GPL)<br/>or ODA SDK (paid)"}
  choice --> adr[new ADR on licensing]
```

- `@cadweb/dxf` is headless (strings in, strings out), with round-trip tests on real files from several CAD programs.
- LibreDWG's GPL affects how the app can be licensed; ODA costs money. Decide when users need DWG.

## Consequences

Students exchange files through DXF from M2. The product is its own editor that works with these formats, not a copy of another product's name, look or branding.
