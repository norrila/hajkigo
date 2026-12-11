// interact_bench.mjs — how fast a web map answers a map click and a search, in a
// real (headless) browser, several runs, median. Complements service_bench.mjs,
// which times the same services without a browser.
//
// Each run opens the page in a fresh tab, waits for the network to settle, then:
//   click  — clicks the middle of the OpenLayers map (.ol-viewport) and records
//            click_ms     click to the end of the last Fetch/XHR it caused
//                         (includes OpenLayers' singleclick wait of about 250 ms,
//                         which every viewer here pays)
//            click_req    number of those Fetch/XHR requests
//            click_kB     their bytes (compressed)
//   search — focuses the search box, types the query in one go (no Enter: hajkigo
//            and Hajk both search as you type, and Enter zooms to a hit), and records
//            search_ms    typing to the expected text appearing on the page
//                         (includes each viewer's own typing delay)
//            search_net_ms first search request start to last end: the services' part
//            search_req, search_kB  as for click
// Tiles are left out of click and search: a viewer that moves the map afterwards
// would otherwise be charged for redrawing it.
//
// Usage:
//   node tools/bench/interact_bench.mjs --runs 5 --query "DEMO 85" --expect "DEMO 85:1" \
//     hajkigo=http://127.0.0.1:8080/?map=demo@#q \
//     hajk_gs=http://127.0.0.1:3003/?m=geoserver@input[placeholder="Sök..."] \
//     origo_gs=http://127.0.0.1:9966/geoserver.html
// Each target is name=url, optionally @<CSS selector of its search box>; without
// one, only the click is measured. Appends one row per run to
// tools/bench/results/interact_bench.csv and prints medians.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser, median, trackNetwork, VIEWPORT, waitForIdle, withTab } from "./cdp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_CSV = path.join(HERE, "results", "interact_bench.csv");
// Network silence that counts as "settled", after load and after each action.
// Longer than any viewer's click or typing delay, so a late request is not missed.
const IDLE_WINDOW_MS = 1500;
// Give up on a page or action that never settles.
const TIMEOUT_MS = 45000;
// Requests that count as "the answer": the service calls, not tiles, fonts or scripts.
const ANSWER_TYPES = new Set(["Fetch", "XHR"]);

function parseArgs(argv) {
  const opts = { runs: 5, query: null, expect: null, targets: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--runs") opts.runs = Number(argv[++i]);
    else if (a === "--query") opts.query = argv[++i];
    else if (a === "--expect") opts.expect = argv[++i];
    else if (a.includes("=")) {
      const [name, rest] = a.split(/=(.*)/s);
      const at = rest.indexOf("@");
      opts.targets.push(at < 0 ? { name, url: rest, searchBox: null } : { name, url: rest.slice(0, at), searchBox: rest.slice(at + 1) });
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!opts.targets.length) throw new Error("give at least one name=url[@search box selector]");
  if (!(opts.runs >= 1)) throw new Error("--runs must be >= 1");
  if (opts.targets.some((t) => t.searchBox) && !(opts.query && opts.expect))
    throw new Error("a target has a search box: give --query and --expect");
  return opts;
}

// The Fetch/XHR requests that started at or after t0, and their totals.
function answers(net, t0) {
  const rs = [...net.log.values()].filter((r) => r.start >= t0 && ANSWER_TYPES.has(r.type));
  const failed = rs.filter((r) => r.failed || r.end === null);
  if (failed.length) throw new Error(`requests failed or never finished: ${failed.map((r) => r.url).join(", ")}`);
  return {
    count: rs.length,
    kB: rs.reduce((s, r) => s + r.bytes, 0) / 1024,
    firstStart: rs.length ? Math.min(...rs.map((r) => r.start)) : null,
    lastEnd: rs.length ? Math.max(...rs.map((r) => r.end)) : null,
  };
}

async function evaluate(cdp, expression) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return result.value;
}

async function measureOnce(browser, target, opts) {
  return withTab(browser, async (cdp) => {
    await cdp.send("Network.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 1, mobile: false });
    const net = trackNetwork(cdp);
    const idle = (since) => waitForIdle(net, { since, idleMs: IDLE_WINDOW_MS, timeoutMs: TIMEOUT_MS });

    await cdp.send("Page.navigate", { url: target.url });
    if (!(await idle(performance.now()))) throw new Error(`${target.name}: page never settled`);

    // Click: the middle of the map viewport, as a real mouse press and release.
    const box = await evaluate(cdp, `(() => { const r = document.querySelector('.ol-viewport')?.getBoundingClientRect();
      return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
    if (!box) throw new Error(`${target.name}: no sized .ol-viewport`);
    const mouse = { x: box.x, y: box.y, button: "left", clickCount: 1 };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
    const tClick = performance.now();
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
    if (!(await idle(tClick))) throw new Error(`${target.name}: click never settled`);
    const click = answers(net, tClick);
    if (!click.count) throw new Error(`${target.name}: the click sent no Fetch/XHR request`);
    const row = { click_ms: click.lastEnd - tClick, click_req: click.count, click_kB: click.kB };

    if (target.searchBox) {
      const sel = JSON.stringify(target.searchBox);
      const expect = JSON.stringify(opts.expect);
      if (!(await evaluate(cdp, `(() => { const q = document.querySelector(${sel}); if (!q) return false; q.focus(); return true; })()`)))
        throw new Error(`${target.name}: no search box ${target.searchBox}`);
      if (await evaluate(cdp, `document.body.innerText.includes(${expect})`))
        throw new Error(`${target.name}: ${opts.expect} is on the page before searching`);
      // Polled in the page every animation frame, so the time is when it was drawn, not when we looked.
      const shown = evaluate(cdp, `new Promise((resolve) => { const t0 = performance.now(); (function poll() {
        if (document.body.innerText.includes(${expect})) return resolve(performance.now() - t0);
        if (performance.now() - t0 > ${TIMEOUT_MS}) return resolve(null);
        requestAnimationFrame(poll); })(); })`);
      const tType = performance.now();
      await cdp.send("Input.insertText", { text: opts.query });
      const shownMs = await shown;
      if (shownMs === null) throw new Error(`${target.name}: "${opts.expect}" never appeared after typing "${opts.query}"`);
      if (!(await idle(tType))) throw new Error(`${target.name}: search never settled`);
      const search = answers(net, tType);
      Object.assign(row, { search_ms: shownMs, search_net_ms: search.count ? search.lastEnd - search.firstStart : null,
        search_req: search.count, search_kB: search.kB });
    }
    return row;
  });
}

const COLUMNS = ["click_ms", "click_req", "click_kB", "search_ms", "search_net_ms", "search_req", "search_kB"];
const ROUND = { click_kB: 1, search_kB: 1 }; // decimals kept; the rest are whole numbers

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const browser = await launchBrowser();
  const host = os.hostname();
  const stamp = new Date().toISOString();
  fs.mkdirSync(path.dirname(RESULTS_CSV), { recursive: true });
  if (!fs.existsSync(RESULTS_CSV))
    fs.writeFileSync(RESULTS_CSV, ["timestamp", "machine", "browser", "target", "url", "query", "run", ...COLUMNS].join(",") + "\n");
  const fmt = (c, v) => (v === null || v === undefined ? "" : v.toFixed(ROUND[c] ?? 0));
  console.log(`machine ${host}, ${path.basename(browser.exe)}, ${opts.runs} runs, query "${opts.query ?? ""}"`);
  try {
    const summary = [];
    for (const target of opts.targets) {
      // One unrecorded run per target, so the first recorded run does not pay for
      // the browser starting or a server's first request after it started.
      await measureOnce(browser, target, opts);
      const rows = [];
      for (let run = 1; run <= opts.runs; run++) {
        const r = await measureOnce(browser, target, opts);
        rows.push(r);
        const query = target.searchBox ? JSON.stringify(opts.query) : "";
        fs.appendFileSync(RESULTS_CSV, [stamp, host, path.basename(browser.exe), target.name, target.url, query, run,
          ...COLUMNS.map((c) => fmt(c, r[c]))].join(",") + "\n");
      }
      summary.push({ target: target.name, ...Object.fromEntries(COLUMNS.map((c) => [c, fmt(c, median(rows.map((r) => r[c]))) || "—"])) });
    }
    console.table(summary);
  } finally {
    browser.proc.kill();
  }
}

// exitCode, not exit(): exiting while a DevTools WebSocket is still closing aborts Node on
// Windows (libuv "UV_HANDLE_CLOSING" assertion, exit 127), which hides the real error's exit code.
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
