// print.mjs — the arithmetic of printing the map at a chosen scale: how large the map is on
// paper, how many pixels that is at a resolution, which ground extent it covers, and the
// length of a scale bar. Pure functions, shared by the viewer and its test.

// ISO 216 paper sizes, millimetres, portrait (width, height).
export const PAPER_MM = { A4: [210, 297], A3: [297, 420] };
// Hajk's admin defaults for its print tool (upstream/hajk/apps/admin/src/views/tools/print.jsx,
// state "scales" and "dpis"); offered as they are until the admin can set them per map.
export const PRINT_SCALES = [200, 400, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 200000];
export const PRINT_DPIS = [72, 150, 300];
// Sheet layout: margin all round, a title band above the map and a footer band below it.
export const MARGIN_MM = 10;
export const HEADER_MM = 12;
export const FOOTER_MM = 14;
export const MM_PER_INCH = 25.4;

// { paper, landscape, scale, dpi } → the sheet and map sizes in mm, the map in image pixels,
// and its ground size in metres (map units of a projected CRS in metres, as SWEREF 99 TM is).
export function printLayout({ paper, landscape, scale, dpi }) {
  const portrait = PAPER_MM[paper];
  if (!portrait) throw new Error(`unknown paper ${paper}`);
  if (!(scale > 0) || !(dpi > 0)) throw new Error(`scale and dpi must be positive: ${scale}, ${dpi}`);
  const pageMm = landscape ? [portrait[1], portrait[0]] : [...portrait];
  const mapMm = [pageMm[0] - 2 * MARGIN_MM, pageMm[1] - 2 * MARGIN_MM - HEADER_MM - FOOTER_MM];
  const pixels = mapMm.map((mm) => Math.round((mm / MM_PER_INCH) * dpi));
  const groundM = mapMm.map((mm) => (mm / 1000) * scale);
  return { pageMm, mapMm, pixels, groundM };
}

// The ground extent [minX, minY, maxX, maxY] of a layout centred on a point.
export function printExtent(center, layout) {
  const [w, h] = layout.groundM;
  return [center[0] - w / 2, center[1] - h / 2, center[0] + w / 2, center[1] + h / 2];
}

// The longest 1, 2 or 5 × 10^n metres not over maxM: a scale bar a reader can count on.
export function scaleBarMetres(maxM) {
  if (!(maxM > 0)) throw new Error(`scale bar needs a positive length: ${maxM}`);
  const power = 10 ** Math.floor(Math.log10(maxM));
  return [5, 2, 1].map((s) => s * power).find((m) => m <= maxM);
}
