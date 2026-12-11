// tooloptions.mjs — the settings an admin can give a map's tools, with their defaults and limits.
// Stored per map in config.map.tool_options (jsonb) as only what differs from the default; read by
// the server (search) and the viewer (print, search) through resolveToolOptions, so a wrong value
// is refused when it is saved, with a reason, instead of breaking the map later.
import { PRINT_SCALES, PRINT_DPIS } from "./print.mjs";

// Limits: a scale below 1:100 is not a map; above 1:10 000 000 the whole of Sweden is a few cm.
// 600 dpi on A3 is about 9 900 px wide; browsers cap a canvas side at some size (16 384 px is often
// quoted, not checked here), so higher is not offered. 50 hits per layer keeps the list readable
// (my choice, not Hajk's). One character matches too much; ten is more than anyone types first.
export const TOOL_OPTIONS = {
  print: {
    scales: { list: true, default: PRINT_SCALES, min: 100, max: 10_000_000 },
    dpis: { list: true, default: PRINT_DPIS, min: 36, max: 600 },
  },
  search: {
    maxHits: { list: false, default: 10, min: 1, max: 50 },
    minChars: { list: false, default: 2, min: 1, max: 10 },
  },
};

function checkNumber(where, v, spec) {
  if (!Number.isInteger(v) || v < spec.min || v > spec.max) {
    throw new Error(`${where}: ${JSON.stringify(v)} is not a whole number from ${spec.min} to ${spec.max}`);
  }
}

// Every tool's every option, the stored value where there is one, else the default. Throws on a
// tool or option it does not know, or a value out of its limits.
export function resolveToolOptions(stored = {}) {
  for (const tool of Object.keys(stored)) {
    if (!TOOL_OPTIONS[tool]) throw new Error(`tool_options: no tool ${tool}`);
    for (const name of Object.keys(stored[tool])) {
      if (!TOOL_OPTIONS[tool][name]) throw new Error(`tool_options: ${tool} has no option ${name}`);
    }
  }
  const out = {};
  for (const [tool, options] of Object.entries(TOOL_OPTIONS)) {
    out[tool] = {};
    for (const [name, spec] of Object.entries(options)) {
      const where = `tool_options.${tool}.${name}`;
      const v = stored[tool]?.[name] ?? spec.default;
      if (spec.list) {
        if (!Array.isArray(v) || !v.length) throw new Error(`${where}: needs at least one value`);
        for (const x of v) checkNumber(where, x, spec);
        out[tool][name] = [...new Set(v)].sort((a, b) => a - b);
      } else {
        checkNumber(where, v, spec);
        out[tool][name] = v;
      }
    }
  }
  return out;
}

// "200, 400, 10 000" → [200, 400, 10000], as typed in the admin. Spaces inside a number are
// thousands separators, as Swedish writes them ("10 000"); commas and semicolons separate.
export function parseNumberList(text) {
  return String(text).split(/[,;]/).map((s) => s.replace(/\s/g, "")).filter(Boolean).map((s) => {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error(`"${s}" is not a number`);
    return n;
  });
}
