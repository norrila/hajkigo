// template.test.mjs — a layer's click template (Hajk infobox syntax) becomes safe HTML.

import test from "node:test";
import assert from "node:assert/strict";
import { renderTemplate, templateFields, withTemplateFields } from "../app/shared/template.mjs";

const PARCEL = { designation: "DEMO 85:1", area_m2: 812.5, url: "https://example.org/a?b=1&c=2" };

test("placeholders are filled, in Hajk's {column} syntax", () => {
  assert.equal(renderTemplate("Fastighet {designation}, {area_m2} m²", PARCEL), "<p>Fastighet DEMO 85:1, 812.5 m²</p>");
});

test("values are escaped and never read as Markdown", () => {
  const html = renderTemplate("**{x}**", { x: "<script>alert(1)</script> *not em* [a](javascript:x)" });
  assert.equal(html, "<p><strong>&lt;script&gt;alert(1)&lt;/script&gt; *not em* [a](javascript:x)</strong></p>");
});

test("links only to http(s) or mailto; anything else keeps its label only", () => {
  assert.equal(renderTemplate("[Läs](javascript:alert)", {}), "<p>Läs</p>");
  assert.match(renderTemplate("[Läs]({url})", PARCEL), /<a href="https:\/\/example\.org\/a\?b=1&amp;c=2"/);
  assert.equal(renderTemplate("[Läs]({x})", { x: "javascript:alert(1)" }), "<p>Läs</p>");
  assert.equal(renderTemplate("![Bild]({x})", { x: "data:image/png;base64,AA" }), "<p>Bild</p>");
});

test("a lone URL value becomes a link, as in Hajk", () => {
  assert.equal(renderTemplate("{url}", PARCEL),
    '<p><a href="https://example.org/a?b=1&amp;c=2" target="_blank" rel="noopener">https://example.org/a?b=1&amp;c=2</a></p>');
});

test("headings, lists, paragraphs and line breaks", () => {
  const html = renderTemplate("## {designation}\n\n- Area: {area_m2}\n- *Demo*\n\nRad 1\nRad 2", PARCEL);
  assert.equal(html, "<h5>DEMO 85:1</h5><ul><li>Area: 812.5</li><li><em>Demo</em></li></ul><p>Rad 1<br>Rad 2</p>");
});

test("a column the feature lacks is an error, not a blank", () => {
  assert.throws(() => renderTemplate("{designaton}", PARCEL), /designaton/);
});

test("fields, and the columns a layer must hand over", () => {
  assert.deepEqual(templateFields("{a} {b|upper()} {{if c}} { a }"), ["a"]);
  assert.deepEqual(withTemplateFields(["x", "a"], "{a} {y}"), ["x", "a", "y"]);
  assert.equal(withTemplateFields(null, "{a}"), null);
});
