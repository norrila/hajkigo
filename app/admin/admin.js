// admin.js — publish PostGIS tables and services as layers, put layers into
// maps, and give users their groups. Talks to /api/admin/* (open from the
// server's own machine, or through the sign-in proxy to HAJKIGO_ADMIN_GROUPS:
// docs/sign-in.md). Every save is checked by the server against the database;
// a bad table or column name is refused, never half-saved.

import { icon } from "../viewer/icons.js";
import { TOOL_OPTIONS, parseNumberList } from "../shared/tooloptions.mjs";
import { KIND_SERVICE, wmsLayers, wmtsLayers, wfsFeatureTypes } from "../shared/capabilities.mjs";

const KINDS = ["postgis", "wms", "wmts", "wfs", "xyz", "cog"];
// The admin's words for each tool setting in app/shared/tooloptions.mjs; a setting missing here is an error.
const OPTION_LABELS = {
  print: { scales: "Utskrift: skalor (1:N)", dpis: "Utskrift: upplösningar (dpi)" },
  search: { maxHits: "Sök: träffar per lager", minChars: "Sök: minsta antal tecken" },
};
const TOOLS = ["search", "info", "measure", "report", "print", "sketch", "share", "position", "coordinates"];
// Groups that may see a map, layer or tool (app/server/access.mjs): typed comma-separated, stored as a list.
const GROUPS_HINT = "Kommaseparerade grupper; tomt = alla.";
const readGroups = (text) => String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const showGroups = (list) => (list ?? []).join(", ");
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let state = { layers: [], maps: [], mapLayers: [], userGroups: [], sources: [] };

async function api(url, method = "GET", body) {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `${r.status}`);
  return data;
}
async function reload() {
  const [cfg, src] = await Promise.all([api("/api/admin/config"), api("/api/admin/sources")]);
  state = { ...cfg, sources: src.sources };
}
function message(text, isError) {
  $("#msg").innerHTML = text ? `<p class="${isError ? "error" : "ok"}" role="${isError ? "alert" : "status"}">${esc(text)}</p>` : "";
}

document.body.innerHTML = `
  <nav aria-label="Administration"><h1>hajkigo admin</h1>
    <a href="#layers">Lager</a><a href="#maps">Kartor</a><a href="#groups">Grupper</a><a href="/" target="_blank">Öppna kartan</a></nav>
  <main><div id="msg"></div><div id="view"></div></main>`;

// ---------- layers ----------
function layersPage() {
  $("#view").innerHTML = `
    <h2>Lager</h2>
    <p><button type="button" class="btn primary" data-new>${icon("plus")} Nytt lager</button></p>
    <table><thead><tr><th>Id</th><th>Namn</th><th>Typ</th><th>Källa</th><th></th></tr></thead><tbody>
    ${state.layers.map((l) => `<tr><td>${esc(l.id)}</td><td>${esc(l.title)}</td><td>${esc(l.kind)}</td>
      <td>${esc(l.kind === "postgis" ? `${l.source_schema}.${l.source_table}` : l.url)}</td>
      <td><button type="button" class="btn" data-edit="${esc(l.id)}" aria-label="Redigera ${esc(l.title)}" title="Redigera">${icon("edit")}</button></td></tr>`).join("")}
    </tbody></table><div id="form"></div>`;
}
const sameSource = (s, l) => s.schema === l.source_schema && s.table === l.source_table;
function layerForm(l = { kind: "postgis", style: {} }) {
  const isNew = !l.id;
  const src = state.sources;
  $("#form").innerHTML = `
    <form id="layer-form">
      <h3 class="wide">${isNew ? "Nytt lager" : `Redigera ${esc(l.id)}`}</h3>
      <label for="f-id">Id</label><input id="f-id" name="id" required pattern="[a-z0-9_\\-]{1,64}" value="${esc(l.id)}" ${isNew ? "" : "readonly"}>
      <label for="f-title">Namn</label><input id="f-title" name="title" required value="${esc(l.title)}">
      <label for="f-kind">Typ</label><select id="f-kind" name="kind">${KINDS.map((k) => `<option ${k === l.kind ? "selected" : ""}>${k}</option>`).join("")}</select>
      <label for="f-source">Tabell (PostGIS)</label><select id="f-source"><option value="">–</option>
        ${src.map((s, i) => `<option value="${i}" ${sameSource(s, l) ? "selected" : ""}>${esc(s.schema)}.${esc(s.table)} (${esc(s.type)}, ${s.srid})</option>`).join("")}</select>
      <label for="f-id_column">Id-kolumn</label><input id="f-id_column" name="id_column" value="${esc(l.id_column)}">
      <label for="f-info_columns">Kolumner vid klick</label><input id="f-info_columns" name="info_columns" value="${esc((l.info_columns ?? []).join(", "))}" aria-describedby="h-info">
      <span></span><span id="h-info" class="hint">Kommaseparerat; tomt = alla kolumner.</span>
      <label for="f-info_template">Mall vid klick</label><textarea id="f-info_template" name="info_template" aria-describedby="h-template">${esc(l.info_template)}</textarea>
      <span></span><span id="h-template" class="hint">Markdown med {kolumn}, som Hajks infobox; tomt = tabell.</span>
      <label for="f-search_column">Sökbar kolumn</label><input id="f-search_column" name="search_column" value="${esc(l.search_column)}">
      <label for="f-search_url">Sök-WFS (WMS-lager)</label><input id="f-search_url" name="search_url" value="${esc(l.search_url)}" aria-describedby="h-search_url">
      <span></span><span id="h-search_url" class="hint">WFS som söks för ett WMS-lager, som Hajks söktjänst; ett WFS-lager söker i sin egen URL.</span>
      <label for="f-info_url">Klick-WMS (WMTS-lager)</label><input id="f-info_url" name="info_url" value="${esc(l.info_url)}" aria-describedby="h-info_url">
      <span></span><span id="h-info_url" class="hint">WMS som svarar på klick i WMTS-lagret, med samma lagernamn, som Origos featureinfoLayer; tomt = ingen information.</span>
      <label for="f-url">URL (WMS/WMTS/WFS/XYZ/COG)</label><input id="f-url" name="url" value="${esc(l.url)}">
      <span></span><span id="h-list" class="hint"><button type="button" class="btn" data-list-layers>Visa tjänstens lager</button> WMS, WMTS och WFS: läser GetCapabilities, som Hajks lagerhanterare.</span>
      <label for="f-pick" hidden>Lager i tjänsten</label><select id="f-pick" hidden aria-describedby="h-list"></select>
      <label for="f-service_layer">Tjänstens lagernamn</label><input id="f-service_layer" name="service_layer" value="${esc(l.service_layer)}">
      <label for="f-tile_matrix">Tilematris (WMTS)</label><textarea id="f-tile_matrix" name="tile_matrix" readonly aria-describedby="h-matrix">${esc(l.tile_matrix ? JSON.stringify(l.tile_matrix) : "")}</textarea>
      <span></span><span id="h-matrix" class="hint"><button type="button" class="btn" data-read-matrix>Läs från tjänsten</button> Läses en gång ur GetCapabilities och sparas med lagret.</span>
      <label for="f-style">Stil (JSON)</label><textarea id="f-style" name="style">${esc(JSON.stringify(l.style ?? {}))}</textarea>
      <label for="f-attribution">Upphov</label><input id="f-attribution" name="attribution" value="${esc(l.attribution)}">
      <label for="f-min_zoom">Minsta zoomnivå</label><input id="f-min_zoom" name="min_zoom" type="number" value="${esc(l.min_zoom)}">
      <label for="f-groups">Synligt för</label><input id="f-groups" name="groups" aria-describedby="h-groups" value="${esc(showGroups(l.groups))}">
      <span></span><span id="h-groups" class="hint">${GROUPS_HINT}</span>
      <label for="f-queryable">Svarar på klick (WMS)</label><input id="f-queryable" name="queryable" type="checkbox" aria-describedby="h-queryable" ${l.queryable === false ? "" : "checked"}>
      <span></span><span id="h-queryable" class="hint">Sätts från tjänstens queryable när lagret väljs; av = ingen fråga vid klick.</span>
      <label for="f-bg">Bakgrundskarta</label><input id="f-bg" name="is_background" type="checkbox" ${l.is_background ? "checked" : ""}>
      <div class="actions">
        <button type="submit" class="btn primary">OK</button>
        <button type="button" class="btn" data-cancel>Avbryt</button>
        ${isNew ? "" : `<button type="button" class="btn" data-delete="${esc(l.id)}" title="Tar bort lagret från alla kartor">${icon("trash")} Ta bort lager</button>`}
      </div>
    </form>`;
  const form = $("#layer-form");
  form.dataset.source = JSON.stringify(src.find((s) => sameSource(s, l)) ?? null);
  $("#f-pick").addEventListener("change", (ev) => pickLayer(form, ev.target.selectedOptions[0]));
  $("#f-source").addEventListener("change", (ev) => {
    const s = src[Number(ev.target.value)];
    form.dataset.source = JSON.stringify(ev.target.value === "" ? null : s);
    if (s && !form.id_column.value) form.id_column.value = s.columns.includes("id") ? "id" : s.columns[0];
  });
}
// A service's GetCapabilities as text, fetched by the server (/api/admin/capabilities).
async function capabilities(url, service) {
  const r = await fetch(`/api/admin/capabilities?${new URLSearchParams({ url, service })}`);
  if (!r.ok) throw new Error(`GetCapabilities: ${(await r.json().catch(() => ({}))).error ?? r.status}`);
  return r.text();
}
// Lists the layers the service at the form's URL offers, in a list to pick from; picking one fills
// in the service's layer name, and the title if it is empty. Parsers are loaded only when asked for.
async function listLayers(form) {
  const pick = $("#f-pick");
  try {
    const service = KIND_SERVICE[form.kind.value];
    if (!service) throw new Error(`Typen ${form.kind.value} läses inte från en tjänst; välj wms, wmts eller wfs.`);
    const url = form.url.value.trim();
    if (!url) throw new Error("Fyll i tjänstens URL först.");
    const text = await capabilities(url, service);
    let layers;
    if (service === "WFS") layers = wfsFeatureTypes(new DOMParser().parseFromString(text, "application/xml"));
    else {
      const { default: Reader } = await (service === "WMS" ? import("ol/format/WMSCapabilities.js") : import("ol/format/WMTSCapabilities.js"));
      const caps = new Reader().read(text);
      layers = service === "WMS" ? wmsLayers(caps) : wmtsLayers(caps);
    }
    if (!layers.length) throw new Error(`Tjänsten har inga ${service}-lager.`);
    const current = form.service_layer.value.trim();
    pick.innerHTML = `<option value="">– välj ett av ${layers.length} –</option>` + layers.map((l) =>
      `<option value="${esc(l.name)}" data-title="${esc(l.title)}"${l.queryable === undefined ? "" : ` data-queryable="${l.queryable}"`} ${l.name === current ? "selected" : ""}>${esc(l.group ? `${l.group} / ${l.title}` : l.title)} (${esc(l.name)})</option>`).join("");
    pick.hidden = pick.labels[0].hidden = false;
    pick.focus();
    message(`${layers.length} lager i tjänsten.`);
  } catch (e) {
    message(e.message, true);
  }
}
async function pickLayer(form, option) {
  if (!option.value) return;
  form.service_layer.value = option.value;
  if (!form.title.value.trim()) form.title.value = option.dataset.title;
  if (option.dataset.queryable) form.queryable.checked = option.dataset.queryable === "true";
  if (form.kind.value === "wmts") await readMatrix(form);
}
// A WMTS layer's tile matrix, read once from the service's capabilities and saved with the
// layer; the viewer then never fetches the capabilities.
async function readMatrix(form) {
  try {
    const url = form.url.value.trim();
    const name = form.service_layer.value.trim();
    if (!url || !name) throw new Error("Fyll i URL och tjänstens lagernamn först.");
    const text = await capabilities(url, "WMTS");
    const [{ default: WMTSCapabilities }, { default: proj4 }, { PROJECTION, PROJ4_DEF, tileResolutions }, { wmtsTileMatrix }] = await Promise.all([
      import("ol/format/WMTSCapabilities.js"), import("proj4"), import("../shared/grid.mjs"), import("../shared/wmts.mjs")]);
    const caps = new WMTSCapabilities().read(text);
    const m = wmtsTileMatrix(caps, { layerName: name, projection: PROJECTION, toProjected: (ll) => proj4("EPSG:4326", PROJ4_DEF, ll),
      preferResolutions: tileResolutions() });
    form.tile_matrix.value = JSON.stringify(m);
    message(`Tilematrisen ${m.matrixSet} (${m.matrixIds.length} nivåer) är inläst; spara lagret.`);
  } catch (e) {
    message(e.message, true);
  }
}
async function saveLayer(form) {
  const f = new FormData(form);
  const isPostgis = f.get("kind") === "postgis";
  const source = isPostgis ? JSON.parse(form.dataset.source) : null;
  const num = (v) => (v === "" || v == null ? null : Number(v));
  let style;
  try {
    style = JSON.parse(f.get("style") || "{}");
  } catch (e) {
    throw new Error(`Stilen är inte giltig JSON: ${e.message}`);
  }
  await api(`/api/admin/layers/${encodeURIComponent(f.get("id"))}`, "PUT", {
    title: f.get("title"),
    kind: f.get("kind"),
    source_schema: source?.schema ?? null,
    source_table: source?.table ?? null,
    geom_column: source?.geom ?? null,
    id_column: f.get("id_column") || null,
    info_columns: f.get("info_columns") ? f.get("info_columns").split(",").map((s) => s.trim()).filter(Boolean) : null,
    info_template: f.get("info_template")?.trim() || null,
    search_column: f.get("search_column") || null,
    search_url: f.get("search_url") || null,
    info_url: f.get("info_url") || null,
    url: f.get("url") || null,
    service_layer: f.get("service_layer") || null,
    tile_matrix: f.get("tile_matrix") ? JSON.parse(f.get("tile_matrix")) : null,
    style,
    attribution: f.get("attribution") || null,
    min_zoom: num(f.get("min_zoom")),
    is_background: f.get("is_background") === "on",
    queryable: f.get("queryable") === "on",
    groups: readGroups(f.get("groups")),
  });
}

// ---------- maps ----------
function mapsPage(mapId = state.maps[0]?.id) {
  const m = state.maps.find((x) => x.id === mapId) ?? { tools: [] };
  const entries = new Map(state.mapLayers.filter((ml) => ml.map_id === mapId).map((ml) => [ml.layer_id, ml]));
  const row = (l) => {
    const e = entries.get(l.id);
    return `<tr data-layer="${esc(l.id)}"><td><input type="checkbox" aria-label="Med i kartan: ${esc(l.title)}" data-k="in" ${e ? "checked" : ""}></td>
      <td>${esc(l.title)}</td><td><input data-k="group_title" aria-label="Grupp för ${esc(l.title)}" value="${esc(e?.group_title)}"></td>
      <td><input data-k="sort_order" type="number" aria-label="Ordning för ${esc(l.title)}" value="${esc(e?.sort_order ?? 0)}"></td>
      <td><input type="checkbox" data-k="visible" aria-label="Tänt från start: ${esc(l.title)}" ${(e?.visible ?? true) ? "checked" : ""}></td>
      <td><input data-k="opacity" type="number" min="0" max="1" step="0.05" aria-label="Opacitet för ${esc(l.title)}" value="${esc(e?.opacity ?? 1)}"></td></tr>`;
  };
  $("#view").innerHTML = `
    <h2>Kartor</h2>
    <label for="pick">Karta</label>
    <select id="pick">${state.maps.map((x) => `<option value="${esc(x.id)}" ${x.id === mapId ? "selected" : ""}>${esc(x.title)}</option>`).join("")}
      <option value="" ${mapId ? "" : "selected"}>+ Ny karta</option></select>
    <form id="map-form">
      <label for="m-id">Id</label><input id="m-id" name="id" required pattern="[a-z0-9_\\-]{1,64}" value="${esc(m.id)}" ${m.id ? "readonly" : ""}>
      <label for="m-title">Namn</label><input id="m-title" name="title" required value="${esc(m.title)}">
      <label for="m-e">Startpunkt E (SWEREF 99 TM)</label><input id="m-e" name="center_e" type="number" required value="${esc(m.center_e)}">
      <label for="m-n">Startpunkt N (SWEREF 99 TM)</label><input id="m-n" name="center_n" type="number" required value="${esc(m.center_n)}">
      <label for="m-z">Startzoom</label><input id="m-z" name="zoom" type="number" step="0.1" required value="${esc(m.zoom)}">
      <label for="m-a11y">Tillgänglighetsredogörelse (webbadress)</label><input id="m-a11y" name="accessibility_url" type="url" placeholder="https://" value="${esc(m.accessibility_url ?? "")}">
      <label for="m-groups">Synlig för</label><input id="m-groups" name="groups" aria-describedby="h-groups" value="${esc(showGroups(m.groups))}">
      <span></span><span id="h-groups" class="hint">${GROUPS_HINT}</span>
      <span>Verktyg</span><div>${TOOLS.map((tl) => `<label><input type="checkbox" name="tools" value="${tl}" ${m.tools.includes(tl) ? "checked" : ""}> ${tl}</label> `).join("")}</div>
      ${TOOLS.map((tl) => `<label for="tg-${tl}">Grupper för ${tl}</label><input id="tg-${tl}" name="tg.${tl}" aria-describedby="h-groups" value="${esc(showGroups(m.tool_groups?.[tl]))}">`).join("")}
      ${toolOptionFields(m.tool_options ?? {})}
      <div class="wide"><table><caption class="hint">Lager i kartan — lägre ordning ritas underst.</caption>
        <thead><tr><th>Med</th><th>Lager</th><th>Grupp</th><th>Ordning</th><th>Tänt</th><th>Opacitet</th></tr></thead>
        <tbody>${state.layers.map(row).join("")}</tbody></table></div>
      <div class="actions"><button type="submit" class="btn primary">OK</button>
        ${m.id ? `<a class="btn" href="/?map=${encodeURIComponent(m.id)}" target="_blank">Öppna kartan</a>` : ""}</div>
    </form>`;
  $("#pick").addEventListener("change", (ev) => mapsPage(ev.target.value || undefined));
}
// One field per tool setting. Empty means the default, shown greyed as the placeholder; only what
// is filled in is stored, so a later change of a default reaches every map that did not set it.
function toolOptionFields(stored) {
  const show = (v) => (Array.isArray(v) ? v.join(", ") : v ?? "");
  return Object.entries(TOOL_OPTIONS).flatMap(([tool, options]) => Object.entries(options).map(([name, spec]) => {
    const label = OPTION_LABELS[tool]?.[name];
    if (!label) throw new Error(`no admin label for tool option ${tool}.${name}`);
    const id = `o-${tool}-${name}`;
    return `<label for="${id}">${label}</label><input id="${id}" name="opt.${tool}.${name}"
      value="${esc(show(stored[tool]?.[name]))}" placeholder="${esc(show(spec.default))}">`;
  })).join("");
}
// The filled-in settings as stored; the server checks them (resolveToolOptions) and says what is wrong.
function readToolOptions(f) {
  const out = {};
  for (const [tool, options] of Object.entries(TOOL_OPTIONS)) {
    for (const [name, spec] of Object.entries(options)) {
      const text = String(f.get(`opt.${tool}.${name}`) ?? "").trim();
      if (!text) continue;
      const values = parseNumberList(text);
      if (!spec.list && values.length !== 1) throw new Error(`${OPTION_LABELS[tool][name]}: ett tal`);
      (out[tool] ??= {})[name] = spec.list ? values : values[0];
    }
  }
  return out;
}
// Only tools the map has and that name groups are stored; the server refuses groups for a tool it lacks.
function readToolGroups(f) {
  const tools = f.getAll("tools");
  return Object.fromEntries(TOOLS.map((tl) => [tl, readGroups(f.get(`tg.${tl}`))])
    .filter(([tl, groups]) => tools.includes(tl) && groups.length));
}
async function saveMap(form) {
  const f = new FormData(form);
  const id = f.get("id");
  await api(`/api/admin/maps/${encodeURIComponent(id)}`, "PUT", {
    title: f.get("title"), center_e: Number(f.get("center_e")), center_n: Number(f.get("center_n")),
    zoom: Number(f.get("zoom")), tools: f.getAll("tools"), tool_options: readToolOptions(f),
    accessibility_url: f.get("accessibility_url").trim(),
    groups: readGroups(f.get("groups")),
    tool_groups: readToolGroups(f),
  });
  const rows = [...form.querySelectorAll("tr[data-layer]")].filter((tr) => tr.querySelector('[data-k="in"]').checked);
  const val = (tr, k) => tr.querySelector(`[data-k="${k}"]`);
  await api(`/api/admin/maps/${encodeURIComponent(id)}/layers`, "PUT", rows.map((tr) => ({
    layer_id: tr.dataset.layer,
    group_title: val(tr, "group_title").value,
    sort_order: Number(val(tr, "sort_order").value),
    visible: val(tr, "visible").checked,
    opacity: Number(val(tr, "opacity").value),
  })));
  return id;
}

// ---------- users and groups (config.user_group) ----------
// Groups the sign-in proxy does not send (IIS sends a name only) are kept here, per user name.
function groupsPage(edit) {
  const u = state.userGroups.find((r) => r.user_name === edit) ?? { user_name: "", groups: [] };
  $("#view").innerHTML = `
    <h2>Användare och grupper</h2>
    <p class="hint">Namnet som inloggningen skickar, utan DOMÄN\\. Grupperna läggs till dem inloggningen skickar.</p>
    <table><thead><tr><th>Användare</th><th>Grupper</th><th></th></tr></thead><tbody>
    ${state.userGroups.map((r) => `<tr><td>${esc(r.user_name)}</td><td>${esc(showGroups(r.groups))}</td>
      <td><button type="button" class="btn" data-edit-user="${esc(r.user_name)}" aria-label="Redigera ${esc(r.user_name)}" title="Redigera">${icon("edit")}</button>
      <button type="button" class="btn" data-delete="${esc(r.user_name)}" data-kind="user-groups" aria-label="Ta bort ${esc(r.user_name)}" title="Ta bort">${icon("trash")}</button></td></tr>`).join("")}
    </tbody></table>
    <form id="user-form" class="grid">
      <h3>${u.user_name ? `Ändra ${esc(u.user_name)}` : "Lägg till användare"}</h3><span></span>
      <label for="u-name">Användarnamn</label><input id="u-name" name="user_name" required pattern="[A-Za-z0-9._\\-]{1,104}" value="${esc(u.user_name)}" ${u.user_name ? "readonly" : ""}>
      <label for="u-groups">Grupper</label><input id="u-groups" name="groups" required aria-describedby="h-ugroups" value="${esc(showGroups(u.groups))}">
      <span></span><span id="h-ugroups" class="hint">Kommaseparerade gruppnamn.</span>
      <span></span><div><button class="btn primary">Spara</button> <a href="#groups" class="btn" data-new-user>Ny</a></div>
    </form>`;
}
async function saveUser(form) {
  const f = new FormData(form);
  const name = f.get("user_name").trim();
  await api(`/api/admin/user-groups/${encodeURIComponent(name)}`, "PUT", { groups: readGroups(f.get("groups")) });
  return name.toLowerCase();
}

// ---------- routing and events ----------
function route() {
  const page = ["#maps", "#groups"].includes(location.hash) ? location.hash.slice(1) : "layers";
  for (const a of document.querySelectorAll("nav a[href^='#']")) {
    if (a.getAttribute("href") === `#${page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (page === "maps") mapsPage();
  else if (page === "groups") groupsPage();
  else layersPage();
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  if ("new" in b.dataset) layerForm();
  if (b.dataset.edit) layerForm(state.layers.find((l) => l.id === b.dataset.edit));
  if (b.dataset.editUser) groupsPage(b.dataset.editUser);
  if ("cancel" in b.dataset) $("#form").innerHTML = "";
  if ("readMatrix" in b.dataset) await readMatrix(b.form);
  if ("listLayers" in b.dataset) await listLayers(b.form);
  if (b.dataset.delete) {
    // Irreversible: the first click turns the button into a worded confirmation.
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1";
      b.textContent = `Bekräfta: ta bort ${b.dataset.delete} permanent`;
      return;
    }
    try {
      // A user's groups are removed by saving an empty list; a layer by DELETE.
      if (b.dataset.kind === "user-groups") {
        await api(`/api/admin/user-groups/${encodeURIComponent(b.dataset.delete)}`, "PUT", { groups: [] });
      } else {
        await api(`/api/admin/layers/${encodeURIComponent(b.dataset.delete)}`, "DELETE");
      }
      await reload();
      route();
      message(b.dataset.kind === "user-groups" ? `Användaren ${b.dataset.delete} är borttagen.` : `Lagret ${b.dataset.delete} är borttaget.`);
    } catch (e) {
      message(e.message, true);
    }
  }
});
// getAttribute, not .id: the layer form has a field named "id", which shadows form.id.
document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    if (ev.target.getAttribute("id") === "layer-form") {
      await saveLayer(ev.target);
      await reload();
      layersPage();
      message("Lagret är sparat.");
    } else if (ev.target.getAttribute("id") === "map-form") {
      const id = await saveMap(ev.target);
      await reload();
      mapsPage(id);
      message("Kartan är sparad.");
    } else if (ev.target.getAttribute("id") === "user-form") {
      const name = await saveUser(ev.target);
      await reload();
      groupsPage(name);
      message(`Grupperna för ${name} är sparade.`);
    }
  } catch (e) {
    message(e.message, true);
  }
});
window.addEventListener("hashchange", () => {
  message("");
  route();
});
try {
  await reload();
  route();
} catch (e) {
  message(`Kunde inte läsa konfigurationen: ${e.message}`, true);
}
