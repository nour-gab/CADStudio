import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(<App />);

// Drop-down menus (<details>) open as fixed layers under their summary: the ribbon and the
// palettes scroll, and a scroll box clips anything absolutely placed inside it.
document.addEventListener(
  "toggle",
  (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.open || d.matches(".context-menu")) return;
    const menu = d.querySelector<HTMLElement>(":scope > .menu");
    const summary = d.querySelector(":scope > summary");
    if (!menu || !summary) return;
    for (const other of document.querySelectorAll("details[open]")) {
      if (other !== d && !other.contains(d)) other.removeAttribute("open");
    }
    const r = summary.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.top = `${r.bottom}px`;
    menu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.maxHeight = `${window.innerHeight - r.bottom - 8}px`;
  },
  true,
);
// A click outside an open menu closes it, as menus do everywhere else; so does scrolling what
// is under it or resizing the window (the fixed menu would stay where its summary was).
const closeOutside = (e: Event) => {
  for (const d of document.querySelectorAll("details[open]")) {
    if (!(e.target instanceof Node && d.contains(e.target))) d.removeAttribute("open");
  }
};
document.addEventListener("pointerdown", closeOutside);
document.addEventListener("scroll", closeOutside, true);
window.addEventListener("resize", closeOutside);
