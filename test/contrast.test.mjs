// The theme's colour pairs meet WCAG 2.2 contrast in light and dark, read from theme.css itself, so
// a changed token that breaks a pair fails here. WCAG 2.2 (W3C Recommendation, 2023-10-05,
// https://www.w3.org/TR/WCAG22/): 1.4.3 text 4.5:1; 1.4.11 control edges and focus 3:1; the
// relative luminance and contrast ratio formulas are the ones defined in its glossary.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const CSS = fs.readFileSync(new URL("../app/viewer/theme.css", import.meta.url), "utf8");
const TEXT_MIN = 4.5;
const NON_TEXT_MIN = 3;
const GROUNDS = ["bg", "panel"];
const TEXT = ["text", "muted", "accent"];
const NON_TEXT = ["control-border", "focus"];

// "--name: #rrggbb" declarations of one CSS block, the first block that starts with `selector`.
function tokens(selector) {
  const start = CSS.indexOf(selector);
  assert.ok(start >= 0, `theme.css has no ${selector}`);
  const block = CSS.slice(start, CSS.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
}
const light = tokens(":root {");
const dark = { ...light, ...tokens(':root[data-theme="dark"]') };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

for (const [name, theme] of Object.entries({ light, dark })) {
  test(`${name}: text, control edges and focus against the grounds`, () => {
    for (const ground of GROUNDS) {
      for (const fg of TEXT) assert.ok(ratio(theme[fg], theme[ground]) >= TEXT_MIN, `${fg} on ${ground}: ${ratio(theme[fg], theme[ground]).toFixed(2)}`);
      for (const fg of NON_TEXT) assert.ok(ratio(theme[fg], theme[ground]) >= NON_TEXT_MIN, `${fg} on ${ground}: ${ratio(theme[fg], theme[ground]).toFixed(2)}`);
    }
    assert.ok(ratio(theme["accent-text"], theme.accent) >= TEXT_MIN, "accent-text on accent");
  });
}

test("the dark blocks agree", () => {
  // The media-query block and the [data-theme] block must be the same palette.
  const media = tokens(':root:not([data-theme="light"])');
  assert.deepEqual(media, tokens(':root[data-theme="dark"]'));
});
