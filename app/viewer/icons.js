// icons.js — the one icon set: every symbol in the viewer and admin is drawn
// here, by icon(name). Paths are simple 24x24 strokes drawn for hajkigo (no
// third-party icon font). The SVG is decorative (aria-hidden); the button
// that holds it carries the accessible name.
const PATHS = {
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  layers: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  search: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5L20 20",
  info: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v6M12 7.5v.5",
  ruler: "M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2",
  area: "M4 6l7-3 9 5-3 12-11-2z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  report: "M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3",
  share: "M18 5a2 2 0 1 1 0 .1M6 12a2 2 0 1 1 0 .1M18 19a2 2 0 1 1 0 .1M8 11l8-5M8 13l8 5",
  position: "M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10z",
  theme: "M12 3a9 9 0 1 0 0 18V3z M12 3a9 9 0 0 1 0 18",
  print: "M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z",
  edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
};
export function icon(name) {
  const d = PATHS[name];
  if (!d) throw new Error(`no icon ${name}`);
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
}
// A button showing one icon, named for screen readers and tooltips.
export function iconButton(name, label, extraClass = "") {
  return `<button type="button" class="icon-btn ${extraClass}" aria-label="${label}" title="${label}">${icon(name)}</button>`;
}
