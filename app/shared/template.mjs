// template.mjs — a layer's click template: Markdown with {column} placeholders, the
// syntax of Hajk's "infobox" (upstream/hajk/apps/client/src/components/FeatureInfo/
// FeaturePropsParsing.jsx), so a Hajk layer's template can be pasted in as it is.
//
// Supported, a subset of Markdown (CommonMark 0.31.2 names): headings (#, ##, ###),
// paragraphs (blank line), hard line breaks (single newline), bullet lists (- or *),
// **strong**, *emphasis*, [links](url) and ![images](url). A placeholder whose value is
// a lone http(s) URL becomes a link, as in Hajk.
// Not supported (shown as written): Hajk's filters {column|filter(...)} and {{if}}
// conditionals, HTML, tables, numbered lists.
//
// Safety: values and template text are HTML-escaped; links and images only to http(s)
// (and links to mailto:), checked after the values are put in.

// {name}; not {{...}} nor {name|filter}. A match right after "{" is part of {{...}} and is skipped
// (isPlaceholder): written without a lookbehind, which Safari only reads from 16.4 and which, in a
// module-level literal, would stop the whole viewer from loading there.
const PLACEHOLDER = /{([^{}|]+)}(?!})/g;
const isPlaceholder = (text, index) => text[index - 1] !== "{";
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const SAFE_IMAGE = /^https?:\/\//i;
const LONE_URL = /^https?:\/\/\S+$/i;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The columns a template reads, in order of first use.
export function templateFields(template) {
  if (!template) return [];
  return [...new Set([...template.matchAll(PLACEHOLDER)].filter((m) => isPlaceholder(template, m.index)).map((m) => m[1].trim()))];
}

// The columns a layer must hand over: the chosen ones plus the template's, in that order;
// null (every column) stays null, since every column already includes the template's.
export function withTemplateFields(columns, template) {
  return columns?.length ? [...new Set([...columns, ...templateFields(template)])] : null;
}

// Values go in as tokens between two Unicode private-use characters (U+E000, U+E001),
// which no template or HTML escape contains, so a value can never be read as Markdown.
const TOKEN = (i) => `\uE000${i}\uE001`;
const TOKENS = /\uE000(\d+)\uE001/g;

export function renderTemplate(template, properties) {
  const values = [];
  const missing = templateFields(template).filter((f) => !(f in properties));
  // A misspelt column would leave a silent gap in every card; say so instead.
  if (missing.length) throw new Error(`the template reads ${missing.join(", ")}, which the feature does not have`);
  const tokenised = template.replace(PLACEHOLDER, (whole, name, index) =>
    isPlaceholder(template, index) ? TOKEN(values.push(properties[name.trim()]) - 1) : whole);
  // Markdown is applied to the escaped template text while the values are still tokens;
  // only then do the values go in, escaped, so a value's own * or [ ] stays literal.
  const raw = (s) => s.replace(TOKENS, (_, i) => String(values[i] ?? "")); // URLs, escaped once by the caller
  const plain = (escaped) => escaped.replace(TOKENS, (_, i) => esc(values[i]));
  const linked = (escaped) => escaped.replace(TOKENS, (_, i) => {
    const v = String(values[i] ?? "");
    return LONE_URL.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v);
  });
  const inline = (s) => {
    // Images and links first, so their URLs are not touched by the emphasis rules.
    const parts = [];
    let last = 0;
    for (const m of s.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)) {
      parts.push(linked(emphasis(esc(s.slice(last, m.index)))));
      const url = raw(m[3]);
      const label = emphasis(esc(m[2]));
      if (m[1]) parts.push(SAFE_IMAGE.test(url) ? `<img src="${esc(url)}" alt="${plain(esc(m[2]))}" loading="lazy">` : plain(label));
      else parts.push(SAFE_LINK.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener">${plain(label)}</a>` : plain(label));
      last = m.index + m[0].length;
    }
    parts.push(linked(emphasis(esc(s.slice(last)))));
    return parts.join("");
  };
  const html = [];
  for (const block of tokenised.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    const h = lines[0].match(/^(#{1,3})\s+(.*)$/);
    if (h && lines.length === 1) {
      html.push(`<h${h[1].length + 3}>${inline(h[2])}</h${h[1].length + 3}>`); // inside a card: h4–h6
    } else if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      html.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ""))}</li>`).join("")}</ul>`);
    } else {
      html.push(`<p>${lines.map(inline).join("<br>")}</p>`);
    }
  }
  return html.join("");
}

// **strong** before *emphasis*; runs on escaped template text whose values are still tokens.
function emphasis(s) {
  return s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");
}
