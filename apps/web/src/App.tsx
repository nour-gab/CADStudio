import { type RibbonButton, ribbonPanels } from "@cadweb/commands";
import type { DrawingMeta } from "@cadweb/engine";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Controller, opensCommandBar, TOGGLES } from "./controller";
import { type Doc, Documents } from "./documents";
import { browserFiles, browserLocks } from "./persist/browser-ports";
import { openIdbStore } from "./persist/idb";
import { storagePreferences } from "./session";

type Tab = "Home" | "View";
const TABS: readonly Tab[] = ["Home", "View"];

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

/** Re-render when the list of drawings, the active one, or a save state changes. */
const useDocuments = (docs: Documents): number => {
  const store = useMemo(() => {
    let version = 0;
    return {
      subscribe: (notify: () => void) =>
        docs.subscribe(() => {
          version++;
          notify();
        }),
      snapshot: () => version,
    };
  }, [docs]);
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
  const [docs, setDocs] = useState<Documents | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        void navigator.storage?.persist?.();
        const d = new Documents({
          store: await openIdbStore(),
          files: browserFiles(),
          locks: browserLocks(),
          prefs: storagePreferences(typeof localStorage === "undefined" ? undefined : localStorage),
          // Safari has no requestIdleCallback
          idle: (f) =>
            "requestIdleCallback" in globalThis ? requestIdleCallback(() => f()) : setTimeout(f, 0),
        });
        await d.start();
        setDocs(d);
      } catch (e) {
        setFailed(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);
  if (failed) return <p className="loading">Cannot start: {failed}</p>;
  if (!docs) return <p className="loading">Opening drawings…</p>;
  return <Workspace docs={docs} />;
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
function Workspace({ docs }: { docs: Documents }) {
  useDocuments(docs);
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
  const { editor, viewport } = session;
  const [tab, setTab] = useState<Tab>("Home");
  const panels = useMemo(() => ribbonPanels(editor.commands), [editor]);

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
      // File keys work everywhere, also while typing in the command line.
      if (k.ctrl && !k.alt && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        void docs.save(k.shift);
        return;
      }
      if (k.ctrl && !k.alt && !k.shift && e.key === "o") {
        e.preventDefault();
        void docs.openFile();
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        setShowHistory((v) => !v);
        return;
      }
      if (e.target instanceof HTMLInputElement) return;
      if (opensCommandBar(k)) {
        e.preventDefault();
        setCommand((c) => c + e.key);
        input.current?.focus();
        return;
      }
      if (session.key(k)) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => session.keyUp(keyOf(e));
    const onBlur = () => session.pointerCancel(); // alt-tab mid-pan, Space released elsewhere
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [session, docs]);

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
        <span className={`icon icon-${b.command.toLowerCase()}`} aria-hidden="true" />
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
    session.submit(text);
    setCommand("");
  };

  return (
    <div className="app">
      <header className="titlebar">
        <span className="brand" aria-hidden="true">
          cw
        </span>
        <div className="qat" role="toolbar" aria-label="quick access">
          <button type="button" onClick={() => void docs.create()} title="New drawing">
            New
          </button>
          <button
            type="button"
            onClick={() => void docs.openFile()}
            title="Open a .cadweb file (Ctrl+O)"
          >
            Open
          </button>
          <button type="button" onClick={() => void docs.save()} title="Save (Ctrl+S)">
            Save
          </button>
          <button type="button" onClick={() => void docs.save(true)} title="Save As (Ctrl+Shift+S)">
            Save As
          </button>
          <details
            className="recent"
            onToggle={(e) => {
              if (e.currentTarget.open) void docs.recent().then(setRecent);
            }}
          >
            <summary title="Recent drawings">Recent</summary>
            <div className="menu" role="menu">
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
            </div>
          </details>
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
                <div className="buttons">{p.buttons.map(ribbonButton)}</div>
                <h2>{p.name}</h2>
              </section>
            ))}
          {tab === "View" && (
            <>
              <section className="panel" aria-label="Navigate">
                <div className="buttons">
                  <button
                    type="button"
                    className="tool"
                    onClick={() => session.fitAll()}
                    title="Zoom to the whole drawing"
                  >
                    Extents
                  </button>
                </div>
                <h2>Navigate</h2>
              </section>
              <section className="panel" aria-label="Interface">
                <div className="buttons">
                  <button
                    type="button"
                    className="tool"
                    onClick={() => session.toggleTheme()}
                    title="Switch between Catppuccin Mocha and Latte (COLORTHEME)"
                  >
                    {status.theme === "dark" ? "Light theme" : "Dark theme"}
                  </button>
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

      <div
        ref={canvas}
        className="canvas"
        data-testid="canvas"
        role="application"
        aria-label="drawing canvas"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: role="application" takes keyboard input
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.focus(); // keys now go to the drawing, not the command bar
          e.currentTarget.setPointerCapture(e.pointerId);
          const [x, y] = local(e);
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
        onContextMenu={(e) => e.preventDefault()} // right click is Enter
        // Safe: the SVG renderer normalizes colours to #rrggbb and escapes every attribute
        // (see the renderer's tests). React only touches the DOM when the string changes.
        // biome-ignore lint/security/noDangerouslySetInnerHtml: output of our own escaping renderer
        dangerouslySetInnerHTML={{ __html: svg }}
      />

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
        <span>{status.snap ?? ""}</span>
        <span data-testid="count">{status.count}</span>
      </div>
    </div>
  );
}
