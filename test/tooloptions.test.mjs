import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveToolOptions, parseNumberList, TOOL_OPTIONS } from "../app/shared/tooloptions.mjs";

test("nothing stored gives every default", () => {
  const o = resolveToolOptions({});
  assert.deepEqual(o.print.dpis, TOOL_OPTIONS.print.dpis.default);
  assert.equal(o.search.maxHits, TOOL_OPTIONS.search.maxHits.default);
});

test("a stored value wins, lists come back sorted without repeats", () => {
  const o = resolveToolOptions({ print: { scales: [5000, 1000, 5000] }, search: { minChars: 3 } });
  assert.deepEqual(o.print.scales, [1000, 5000]);
  assert.equal(o.search.minChars, 3);
  assert.deepEqual(o.print.dpis, TOOL_OPTIONS.print.dpis.default);
});

test("a wrong value is refused with where it is", () => {
  assert.throws(() => resolveToolOptions({ draw: {} }), /no tool draw/);
  assert.throws(() => resolveToolOptions({ print: { size: 1 } }), /print has no option size/);
  assert.throws(() => resolveToolOptions({ print: { dpis: [] } }), /print.dpis: needs at least one/);
  assert.throws(() => resolveToolOptions({ print: { dpis: [1200] } }), /print.dpis: 1200/);
  assert.throws(() => resolveToolOptions({ search: { maxHits: 2.5 } }), /search.maxHits/);
});

test("a typed list reads Swedish thousands separators", () => {
  assert.deepEqual(parseNumberList("200, 400; 10 000"), [200, 400, 10000]);
  assert.deepEqual(parseNumberList(""), []);
  assert.throws(() => parseNumberList("200, abc"), /"abc" is not a number/);
});
