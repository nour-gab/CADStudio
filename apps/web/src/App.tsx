import { type RibbonButton, ribbonPanels } from "@cadweb/commands";
import { readClip } from "@cadweb/doc-model";
import type { DrawingMeta } from "@cadweb/engine";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { appClipboard } from "./clipboard";
import { type Controller, type MenuItem, opensCommandBar, THEMES, TOGGLES } from "./controller";
import { type Doc, Documents } from "./documents";
import { typedFor } from "./keymap";
import { type Apply, LayerDropdown, LayerPalette, PropertiesPalette } from "./palettes";
import { browserFiles, browserLocks } from "./persist/browser-ports";
import { openIdbStore } from "./persist/idb";
import { storagePreferences } from "./session";
import { Workspace as WorkspaceStore } from "./workspace";

type Tab = "Home" | "Insert" | "Annotate" | "View";
const TABS: readonly Tab[] = ["Home", "Insert", "Annotate", "View"];
/** Commands that have an icon in style.css; the others are compact text buttons. */
const ICONS = new Set([
  "LINE",
  "CIRCLE",
  "ARC",
  "RECTANG",
  "PLINE",
  "POLYGON",
  "ELLIPSE",
  "DONUT",
  "POINT",
  "XLINE",
  "RAY",
  "MOVE",
  "ERASE",
]);
const THEME_LABEL = { dark: "Dark (Mocha)", light: "Light (Latte)", contrast: "High contrast" };

/** Re-render when something outside React changes (palettes open, the drawings list). */
const useStore = (store: { subscribe(l: () => void): () => void }): number => {
  const s = useMemo(() => {
    let version = 0;
    return {
      subscribe: (notify: () => void) =>
        store.subscribe(() => {
          version++;
          notify();
        }),
      snapshot: () => version,
    };
  }, [store]);
  return useSyncExternalStore(s.subscribe, s.snapshot);
};

/** Re-render whenever the editor or the viewport changes. A counter is the cheap "version" token. */
const useSession = (session: Controller): number => {
  const store = useMemo(() => {
    let version = 0;
    return {
      subscribe: (notify: () => void) => {
        const bump = () => {
          version++;
          notify();
        };
        const offEditor = session.editor.subscribe(bump);
        const offView = session.viewport.subscribe(bump);
        return () => {
          offEditor();
          offView();
        };
      },
      snapshot: () => version,
    };
  }, [session]);
  return useSyncExternalStore(store.subscribe, store.snapshot);
};

/** What the status bar says about saving: the log is the save, so this is about the browser copy. */
const saveState = (d: Doc): string => {
  const { pending, error } = d.log.state;
  if (error) return `Not saved: ${error}`;
  return pending > 0 ? "Saving…" : "Saved in browser";
};

/**
 * Starts the drawings (reopening the ones that were open: crash recovery), then shows the
 * workspace. Storage is asked to be persistent so the browser does not evict drawings under pressure.
 */
export function App() {
  const [docs, setDocs] = useState<{ docs: Documents; ws: WorkspaceStore } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        void navigator.storage?.persist?.();
        const prefs = storagePreferences(
          typeof localStorage === "undefined" ? undefined : localStorage,
        );
        const d = new Documents({
          store: await openIdbStore(),
          files: browserFiles(),
          locks: browserLocks(),
          prefs,
          // Safari has no requestIdleCallback
          idle: (f) =>
            "requestIdleCallback" in globalThis ? requestIdleCallback(() => f()) : setTimeout(f, 0),
        });
        const ws = new WorkspaceStore(prefs);
        // LAYER, PROPERTIES typed anywhere open their palette.
        d.onShell = (a) => {
          if (a.do !== "palette") return false;
          ws.palette(a.name, a.open);
          return true;
        };
        await d.start();
        setDocs({ docs: d, ws });
      } catch (e) {
        setFailed(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);
  if (failed) return <p className="loading">Cannot start: {failed}</p>;
  if (!docs) return <p className="loading">Opening drawings…</p>;
  return <Workspace docs={docs.docs} ws={docs.ws} />;
}

/** ", L" for a tooltip: the command's first alias, the one students type. */
const aliasOf = (session: Controller, name: string): string => {
  const alias = session.editor.commands.find(name)?.aliases[0];
  return alias ? `, ${alias}` : "";
};

/** A mouse event's position in pixels relative to the canvas: the one DOM-specific conversion. */
const localTo = (
  el: HTMLElement | null,
  e: { clientX: number; clientY: number },
): [number, number] => {
  const r = el?.getBoundingClientRect();
  return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
};

const keyOf = (e: KeyboardEvent) => ({
  key: e.key,
  ctrl: e.ctrlKey || e.metaKey,
  shift: e.shiftKey,
  alt: e.altKey,
});

/**
 * The DOM shell. It converts browser events to numbers for the Controller and prints what the
 * Controller computes (frame, status). No geometry, no tool logic, no undo logic lives here.
 */
function Workspace({ docs, ws }: { docs: Documents; ws: WorkspaceStore }) {
  useStore(docs);
  useStore(ws);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const doc = docs.active;
  const session = doc.controller;
  useSession(session);
  const [recent, setRecent] = useState<readonly DrawingMeta[]>([]);
  const canvas = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [command, setCommand] = useState("");
  const [showHistory, setShowHistory] = useState(false); // F2
  // What the user typed, for ↑/↓ recall (most recent last), and where the recall is.
  const typed = useRef<string[]>([]);
  const recall = useRef(0);
  /** The text being typed began over the drawing: it is the dynamic input at the cursor. */
  const atCursor = useRef(false);
  const { editor, viewport } = session;
  const [tab, setTab] = useState<Tab>("Home");
  const panels = useMemo(() => ribbonPanels(editor.commands), [editor]);
  const apply = useCallback<Apply>((c, name) => editor.apply(c, name), [editor]);
  const closeLayers = useCallback(() => ws.palette("layers", false), [ws]);
  const closeProps = useCallback(() => ws.palette("properties", false), [ws]);

  const local = (e: { clientX: number; clientY: number }) => localTo(canvas.current, e);

  // Keep the camera the same size as the canvas element.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const resize = () => viewport.setSize(el.clientWidth, el.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewport]);

  // Wheel: a NATIVE, non-passive listener. React's onWheel is passive, so it can't stop a trackpad
  // pinch (ctrl + wheel) from zooming the whole page instead of the drawing.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = localTo(el, e);
      session.wheel(x, y, e.deltaY, e.deltaMode);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [session]);

  // Global keyboard: shortcuts go to the controller; a printable key over the drawing starts a
  // command in the command bar (type `L` Enter, as in AutoCAD). The command bar's own keys stay its.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keyOf(e);
      if (e.key === "Shift" && !e.repeat) session.shift(true);
      // Bound keys (keymap.ts) work everywhere, also while typing in the command line. They are
      // the reference's ^C^C macros: cancel what runs, then type the command (the transcript shows it).
      const bound = typedFor(k);
      if (bound) {
        e.preventDefault();
        session.run(bound);
        return;
      }
      if (e.key === "Escape") setMenu(null);
      if (e.key === "F2") {
        e.preventDefault();
        setShowHistory((v) => !v);
        return;
      }
      if (e.target instanceof HTMLInputElement) return;
      if (opensCommandBar(k)) {
        e.preventDefault();
        atCursor.current = true;
        setCommand((c) => c + e.key);
        input.current?.focus();
        return;
      }
      if (session.key(k)) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") session.shift(false);
      session.keyUp(keyOf(e));
    };
    const onBlur = () => session.pointerCancel(); // alt-tab mid-pan, Space released elsewhere
    // Ctrl+C, Ctrl+X, Ctrl+V (and the browser's menu) arrive as clipboard events: the only way to
    // read and write the system clipboard synchronously, so a copy in one tab pastes in another.
    // Text being copied or pasted in the command line stays the browser's.
    const typing = (e: Event) =>
      e.target instanceof HTMLInputElement && e.target.selectionStart !== e.target.selectionEnd;
    const onCopy = (name: "_COPYCLIP" | "_CUTCLIP") => (e: ClipboardEvent) => {
      if (typing(e) || !e.clipboardData) return;
      e.preventDefault();
      appClipboard.event = e.clipboardData;
      try {
        session.run([name]);
      } finally {
        appClipboard.event = null;
      }
    };
    const copy = onCopy("_COPYCLIP");
    const cut = onCopy("_CUTCLIP");
    const paste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (e.target instanceof HTMLInputElement && !readClip(text)) return; // typed text: the input's
      e.preventDefault();
      if (readClip(text)) appClipboard.text = text;
      session.run(["_PASTECLIP"]);
    };
    document.addEventListener("copy", copy);
    document.addEventListener("cut", cut);
    document.addEventListener("paste", paste);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", cut);
      document.removeEventListener("paste", paste);
    };
  }, [session]);

  // Leaving: snapshot when the page is hidden (it may never come back), and warn before closing
  // while writes are still on their way to disk.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") docs.checkpointAll();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (docs.pending) e.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [docs]);

  const { svg } = session.frame();
  const status = session.status();
  const suggestions = session.complete(command);

  // The chrome's colours are CSS variables per theme (style.css); the canvas gets its palette
  // from the same COLORTHEME variable through the scene.
  useEffect(() => {
    document.documentElement.dataset.theme = status.theme;
  }, [status.theme]);

  const run = (input: readonly string[]) => {
    session.run(input);
    canvas.current?.focus(); // the next keys and clicks go to the drawing
  };
  const ribbonButton = (b: RibbonButton) => (
    <span key={b.command} className="split">
      <button
        type="button"
        className={editor.command === b.command ? "tool active" : "tool"}
        onClick={() => run(b.input)}
        title={`${b.label} (${b.command}${aliasOf(session, b.command)})`}
      >
        {ICONS.has(b.command) && (
          <span className={`icon icon-${b.command.toLowerCase()}`} aria-hidden="true" />
        )}
        {b.label}
      </button>
      {b.variants.length > 0 && (
        <details className="variants">
          <summary aria-label={`${b.label} options`} title={`${b.label} options`} />
          <div className="menu" role="menu">
            {b.variants.map((v) => (
              <button
                key={v.label}
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  run(v.input);
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
        </details>
      )}
    </span>
  );

  const send = (text: string) => {
    if (text.trim()) typed.current = [...typed.current.filter((t) => t !== text), text].slice(-50);
    recall.current = typed.current.length;
    session.submit(text, atCursor.current);
    atCursor.current = false;
    setCommand("");
  };

  return (
    <div className="app">
      <header className="titlebar">
        <details
          className="app-menu"
          onToggle={(e) => {
            if (e.currentTarget.open) void docs.recent().then(setRecent);
          }}
        >
          <summary className="brand" title="Application menu" aria-label="Application menu">
            cw
          </summary>
          <div className="menu" role="menu">
            {(
              [
                ["New", "_NEW", "Alt+N"],
                ["Open…", "_OPEN", "Ctrl+O"],
                ["Save", "_QSAVE", "Ctrl+S"],
                ["Save As…", "_SAVEAS", "Ctrl+Shift+S"],
              ] as const
            ).map(([label, cmd, key]) => (
              <button
                key={cmd}
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  run([cmd]);
                }}
              >
                {label}
                <kbd>{key}</kbd>
              </button>
            ))}
            <button type="button" role="menuitem" disabled title="DXF export comes with Step 30">
              Export…
            </button>
            <div className="menu-heading">Recent</div>
            {recent.map((m) => (
              <button
                key={m.id}
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.currentTarget.closest("details")?.removeAttribute("open");
                  void docs.openRecent(m.id);
                }}
              >
                {m.name}
              </button>
            ))}
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.currentTarget.closest("details")?.removeAttribute("open");
                run(["_CLOSE"]);
              }}
            >
              Close
            </button>
          </div>
        </details>
        <div className="qat" role="toolbar" aria-label="quick access">
          <button type="button" onClick={() => run(["_NEW"])} title="New drawing (Alt+N)">
            New
          </button>
          <button type="button" onClick={() => run(["_OPEN"])} title="Open a .cadweb file (Ctrl+O)">
            Open
          </button>
          <button type="button" onClick={() => run(["_QSAVE"])} title="Save (Ctrl+S)">
            Save
          </button>
          <button type="button" onClick={() => run(["_U"])} title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button type="button" onClick={() => run(["_REDO"])} title="Redo (Ctrl+Y)">
            ↷
          </button>
        </div>
        <span className="title" data-testid="title">
          {doc.name}
          {docs.modified(doc) ? " •" : ""} · cadweb
        </span>
        <button
          type="button"
          className="theme"
          onClick={() => session.toggleTheme()}
          title={status.theme === "dark" ? "Light theme (Latte)" : "Dark theme (Mocha)"}
        >
          {status.theme === "dark" ? "☀" : "☾"}
        </button>
      </header>

      <div className="ribbon">
        <div className="tabs" role="tablist" aria-label="ribbon">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? "active" : ""}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="panels" role="toolbar" aria-label={`${tab} tab`}>
          {tab === "Home" &&
            panels.map((p) => (
              <section key={p.name} className="panel" aria-label={p.name}>
                <div
                  className={
                    p.buttons.every((b) => ICONS.has(b.command)) ? "buttons" : "buttons compact"
                  }
                >
                  {p.name === "Layers" && <LayerDropdown doc={editor.engine.doc} apply={apply} />}
                  {p.buttons.map(ribbonButton)}
                </div>
                <h2>{p.name}</h2>
              </section>
            ))}
          {(tab === "Insert" || tab === "Annotate") && (
            <p className="placeholder">
              {tab === "Insert"
                ? "Blocks and references come in a later step."
                : "Text, dimensions and hatches come in a later step."}
            </p>
          )}
          {tab === "View" && (
            <>
              <section className="panel" aria-label="Navigate">
                <div className="buttons">
                  {(
                    [
                      ["Extents", "_E", "Zoom to the whole drawing (ZOOM E)"],
                      ["Window", "_W", "Zoom to a window you pick (ZOOM W)"],
                      ["Previous", "_P", "Back to the previous view (ZOOM P)"],
                    ] as const
                  ).map(([label, opt, title]) => (
                    <button
                      key={label}
                      type="button"
                      className="tool"
                      onClick={() => run(["_ZOOM", opt])}
                      title={title}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <h2>Navigate</h2>
              </section>
              <section className="panel" aria-label="Interface">
                <div className="buttons">
                  {THEMES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={status.theme === t ? "tool active" : "tool"}
                      aria-pressed={status.theme === t}
                      onClick={() => session.setTheme(t)}
                      title={`${THEME_LABEL[t]} (COLORTHEME ${THEMES.indexOf(t)})`}
                    >
                      {THEME_LABEL[t]}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={showHistory ? "tool active" : "tool"}
                    onClick={() => setShowHistory((v) => !v)}
                    title="Command history (F2)"
                  >
                    History
                  </button>
                </div>
                <h2>Interface</h2>
              </section>
              <section className="panel" aria-label="Palettes">
                <div className="buttons">
                  {(["layers", "properties"] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={ws.state.palettes[p] ? "tool active" : "tool"}
                      aria-pressed={ws.state.palettes[p]}
                      onClick={() => ws.palette(p)}
                    >
                      {p === "layers" ? "Layers" : "Properties"}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="tool"
                    onClick={() => ws.dock(ws.state.dock === "right" ? "left" : "right")}
                    title="Dock the palettes on the other side"
                  >
                    Dock {ws.state.dock === "right" ? "left" : "right"}
                  </button>
                </div>
                <h2>Palettes</h2>
              </section>
            </>
          )}
        </div>
      </div>

      <div className="file-tabs" role="tablist" aria-label="open drawings">
        {docs.docs.map((d, i) => (
          <span key={d.id} className={i === docs.activeIndex ? "file-tab active" : "file-tab"}>
            <button
              type="button"
              role="tab"
              className="name"
              aria-selected={i === docs.activeIndex}
              onClick={() => docs.activate(i)}
              title={docs.modified(d) ? `${d.name} (changes not saved to a file)` : d.name}
            >
              {d.name}
              {docs.modified(d) ? " •" : ""}
            </button>
            <button
              type="button"
              className="close"
              aria-label={`Close ${d.name}`}
              title={`Close ${d.name} (it stays in Recent)`}
              onClick={() => void docs.close(i)}
            >
              ×
            </button>
          </span>
        ))}
        <button
          type="button"
          className="file-tab new"
          onClick={() => void docs.create()}
          title="New drawing"
        >
          +
        </button>
      </div>

      <div className="main" data-dock={ws.state.dock}>
        <div
          ref={canvas}
          className="canvas"
          data-testid="canvas"
          role="application"
          aria-label="drawing canvas"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: role="application" takes keyboard input
          tabIndex={0}
          onPointerDown={(e) => {
            setMenu(null);
            e.currentTarget.focus(); // keys now go to the drawing, not the command bar
            e.currentTarget.setPointerCapture(e.pointerId);
            const [x, y] = local(e);
            // Shift or Ctrl + right click: the object snap menu. Opened here, not on contextmenu:
            // Firefox keeps Shift + right click for its own menu and never sends that event.
            const snaps = e.button === 2 && (e.shiftKey || e.ctrlKey) && session.contextMenu(true);
            if (snaps) {
              setMenu({ x: e.clientX, y: e.clientY, items: snaps });
              return;
            }
            session.pointerDown(x, y, e.button, e.shiftKey);
          }}
          onPointerMove={(e) => {
            const [x, y] = local(e);
            session.pointerMove(x, y, e.shiftKey);
          }}
          onPointerUp={(e) => {
            const [x, y] = local(e);
            session.pointerUp(x, y, e.button, e.shiftKey);
          }}
          onPointerCancel={() => session.pointerCancel()}
          onContextMenu={(e) => {
            e.preventDefault(); // while a command runs right click was Enter (pointerDown)
            const items = session.contextMenu(e.shiftKey);
            if (items) setMenu({ x: e.clientX, y: e.clientY, items });
          }}
          // Safe: the SVG renderer normalizes colours to #rrggbb and escapes every attribute
          // (see the renderer's tests). React only touches the DOM when the string changes.
          // biome-ignore lint/security/noDangerouslySetInnerHtml: output of our own escaping renderer
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        {status.tooltip && canvas.current && (
          <div
            className="dyn-tooltip"
            data-testid="dyn-tooltip"
            style={{
              left: canvas.current.offsetLeft + status.tooltip.x + 16,
              top: canvas.current.offsetTop + status.tooltip.y + 36, // below the snap tooltip
            }}
          >
            {status.tooltip.text}
            {command && <span className="dyn-input">{command}</span>}
          </div>
        )}
        {(ws.state.palettes.layers || ws.state.palettes.properties) && (
          <aside className="palettes" aria-label="palettes">
            {ws.state.palettes.layers && (
              <LayerPalette doc={editor.engine.doc} apply={apply} onClose={closeLayers} />
            )}
            {ws.state.palettes.properties && (
              <PropertiesPalette
                doc={editor.engine.doc}
                registry={editor.engine.registry}
                selection={editor.selection.ids}
                apply={apply}
                onClose={closeProps}
              />
            )}
          </aside>
        )}
        {!ws.state.palettes.properties &&
          editor.vars.num("QPMODE") === 1 &&
          editor.selection.ids.length > 0 && (
            <div className="quick-properties">
              <PropertiesPalette
                quick
                doc={editor.engine.doc}
                registry={editor.engine.registry}
                selection={editor.selection.ids}
                apply={apply}
                onClose={() => editor.vars.set("QPMODE", 0)}
              />
            </div>
          )}
      </div>
      {menu && (
        <div
          className="context-menu menu"
          role="menu"
          data-testid="context-menu"
          // In the lower half it opens upwards; it never runs off the window (18 snap items).
          style={
            menu.y > window.innerHeight / 2
              ? {
                  left: menu.x,
                  top: "auto",
                  bottom: window.innerHeight - menu.y,
                  maxHeight: menu.y - 8,
                }
              : { left: menu.x, top: menu.y, maxHeight: window.innerHeight - menu.y - 8 }
          }
          onPointerLeave={() => setMenu(null)}
        >
          {menu.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                session.choose(item);
                canvas.current?.focus();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <div className="layout-tabs" role="tablist" aria-label="model and layouts">
        <button type="button" role="tab" aria-selected className="layout-tab active">
          Model
        </button>
      </div>

      <div className="commandbar">
        {showHistory && (
          <pre
            className="history-window"
            data-testid="history-window"
            role="log"
            aria-label="command history"
          >
            {editor.history.join("\n")}
          </pre>
        )}
        <div className="history" data-testid="history">
          {status.history.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines are a sliding window of text
            <div key={i}>{line}</div>
          ))}
        </div>
        <form
          className="prompt-line"
          onSubmit={(e) => {
            e.preventDefault();
            send(command);
          }}
        >
          <span className="prompt" data-testid="hint">
            {status.prompt}
          </span>
          {status.options.map((name) => (
            <button
              key={name}
              type="button"
              className="option"
              onClick={() => send(name)}
              title={`Choose ${name}`}
            >
              {name}
            </button>
          ))}
          <input
            ref={input}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // Escape cancels: clear the text, cancel the command, back to the drawing.
                e.preventDefault();
                setCommand("");
                session.key({ key: "Escape" });
                canvas.current?.focus();
              } else if (e.key === " ") {
                e.preventDefault(); // Space is Enter on the command line, as in the reference
                send(command);
              } else if (e.key === "Tab" && suggestions[0]) {
                e.preventDefault();
                setCommand(suggestions[0]);
              } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                const n = typed.current.length;
                recall.current = Math.max(
                  0,
                  Math.min(n, recall.current + (e.key === "ArrowUp" ? -1 : 1)),
                );
                setCommand(typed.current[recall.current] ?? "");
              }
            }}
            placeholder="Type a command: L, C, REC, PL, M, E, U (Space or Enter repeats the last)"
            aria-label="command line"
            aria-autocomplete="list"
          />
        </form>
        {suggestions.length > 0 && (
          <div className="suggestions" data-testid="suggestions">
            {suggestions.map((name) => (
              <button key={name} type="button" onClick={() => send(name)}>
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="statusbar">
        <span className="coords" data-testid="cursor">
          {status.cursor}
        </span>
        <span className="model">MODEL</span>
        {TOGGLES.map((t) => (
          <button
            key={t.id}
            type="button"
            className={status.toggles[t.id] ? "toggle on" : "toggle"}
            aria-pressed={status.toggles[t.id]}
            onClick={() => session.toggle(t.id)}
            title={t.title}
          >
            {t.id}
          </button>
        ))}
        {status.message && <span className="message">{status.message}</span>}
        {docs.message && !status.message && <span className="message">{docs.message}</span>}
        <span className="spacer" />
        <span data-testid="save-state" className={doc.log.state.error ? "save error" : "save"}>
          {saveState(doc)}
        </span>
        <span data-testid="status-snap">{status.snap ?? ""}</span>
        <span data-testid="count">{status.count}</span>
      </div>
    </div>
  );
}
