// print.test.mjs — paper, pixel and ground sizes of a print, and the scale bar's length.

import test from "node:test";
import assert from "node:assert/strict";
import { printLayout, printExtent, scaleBarMetres, MARGIN_MM, HEADER_MM, FOOTER_MM } from "../app/shared/print.mjs";

test("A4 landscape at 1:1000 and 150 dpi", () => {
  const l = printLayout({ paper: "A4", landscape: true, scale: 1000, dpi: 150 });
  assert.deepEqual(l.pageMm, [297, 210]);
  const mapMm = [297 - 2 * MARGIN_MM, 210 - 2 * MARGIN_MM - HEADER_MM - FOOTER_MM];
  assert.deepEqual(l.mapMm, mapMm);
  // 1 mm on paper is 1 m on the ground at 1:1000.
  assert.deepEqual(l.groundM, mapMm);
  assert.deepEqual(l.pixels, mapMm.map((mm) => Math.round((mm / 25.4) * 150)));
});

test("portrait keeps the paper upright; unknown paper and zero scale fail", () => {
  assert.deepEqual(printLayout({ paper: "A3", landscape: false, scale: 500, dpi: 72 }).pageMm, [297, 420]);
  assert.throws(() => printLayout({ paper: "A5", landscape: false, scale: 500, dpi: 72 }));
  assert.throws(() => printLayout({ paper: "A4", landscape: false, scale: 0, dpi: 72 }));
});

test("the extent is centred and as large as the ground size", () => {
  const l = printLayout({ paper: "A4", landscape: false, scale: 2000, dpi: 150 });
  const e = printExtent([100, 200], l);
  assert.deepEqual([e[2] - e[0], e[3] - e[1]], l.groundM);
  assert.deepEqual([(e[0] + e[2]) / 2, (e[1] + e[3]) / 2], [100, 200]);
});

test("scale bar: the longest 1, 2 or 5 × 10^n not over the limit", () => {
  assert.equal(scaleBarMetres(69), 50);
  assert.equal(scaleBarMetres(20), 20);
  assert.equal(scaleBarMetres(1999), 1000);
  assert.equal(scaleBarMetres(0.3), 0.2);
  assert.throws(() => scaleBarMetres(0));
});
