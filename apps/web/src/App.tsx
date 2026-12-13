import type { ToolId } from "@cadweb/editor";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Controller, opensCommandBar } from "./controller";
import { createSession } from "./session";

const TOOLS: ReadonlyArray<{ id: ToolId; label: string; key: string }> = [
  { id: "select", label: "Select", key: "S" },
  { id: "line", label: "Line", key: "L" },
  { id: "circle", label: "Circle", key: "C" },
  { id: "rect", label: "Rect", key: "REC" },
  { id: "polyline", label: "Polyline", key: "PL" },
  { id: "move", label: "Move", key: "M" },
];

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
export function App() {
  const session = useMemo(createSession, []);
  useSession(session);
  const canvas = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [command, setCommand] = useState("");
  const [showHistory, setShowHistory] = useState(false); // F2
  // What the user typed, for ↑/↓ recall (most recent last), and where the recall is.
  const typed = useRef<string[]>([]);
  const recall = useRef(0);
  const { editor, viewport } = session;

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
      if (e.key === "F2") {
        e.preventDefault();
        setShowHistory((v) => !v);
        return;
      }
      if (e.target instanceof HTMLInputElement) return;
      const k = keyOf(e);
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
  }, [session]);

  const { svg } = session.frame();
  const status = session.status();
  const suggestions = session.complete(command);

  const send = (text: string) => {
    if (text.trim()) typed.current = [...typed.current.filter((t) => t !== text), text].slice(-50);
    recall.current = typed.current.length;
    session.submit(text);
    setCommand("");
  };

  return (
    <div className="app">
      <div className="toolbar" role="toolbar">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={editor.toolId === t.id ? "active" : ""}
            onClick={() => editor.setTool(t.id)}
            title={`${t.label} (${t.key})`}
          >
            {t.label}
          </button>
        ))}
        <span className="spacer" />
        <button type="button" onClick={() => editor.undo()} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button type="button" onClick={() => editor.redo()} title="Redo (Ctrl+Shift+Z)">
          Redo
        </button>
        <button type="button" onClick={() => session.fitAll()} title="Zoom to the whole drawing">
          Fit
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
        {status.message && <span className="message">{status.message}</span>}
        <span className="spacer" />
        <span data-testid="cursor">{status.cursor}</span>
        <span>{status.snap ?? ""}</span>
        <span data-testid="count">{status.count}</span>
      </div>
    </div>
  );
}
