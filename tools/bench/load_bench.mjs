// load_bench.mjs — measure how fast a web map client becomes usable, cold cache,
// several runs, median. Used to compare Hajk and Origo before merging them, and
// kept to check that hajkigo does not get slower.
//
// It starts a headless Chromium (Chrome or Edge, whichever is installed), opens
// each URL in a fresh tab with the cache disabled, and records:
//   fcp_ms         first contentful paint (browser's own Paint Timing entry)
//   map_canvas_ms  first <canvas> inside an OpenLayers viewport (.ol-viewport)
//                  that has a non-zero size — both Hajk and Origo draw with
//                  OpenLayers, so this is the same signal in each
//   idle_ms        last network response before 1 s of network silence —
//                  includes tiles and WMS from external services, so it varies
//                  with those servers, not only with the client
//   own_kB         bytes transferred from the app's own host (compressed)
//   js_kB          JavaScript transferred from the app's own host (compressed)
//   js_parsed_kB   the same JavaScript uncompressed (what the CPU must parse)
//   requests       number of requests to any host
//   heap_MB        JS heap in use when the network went idle
//
// Usage:
//   node tools/bench/load_bench.mjs --runs 5 --profile none \
//     hajk=http://localhost:3002/ origo=http://localhost:9966/
// Appends one row per run to tools/bench/results/load_bench.csv and prints medians.
//
// Stdlib only (Node >= 22: global WebSocket, fetch). The protocol calls are the
// Chrome DevTools Protocol, https://chromedevtools.github.io/devtools-protocol/ (tip-of-tree).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser, median, trackNetwork, VIEWPORT, waitForIdle, withTab } from "./cdp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_CSV = path.join(HERE, "results", "load_bench.csv");

// Network silence that counts as "settled".
const IDLE_WINDOW_MS = 1000;
// Give up on a page that never settles (e.g. a polling request).
const TIMEOUT_MS = 45000;

// Throttling profiles. "slow4g" uses the values Lighthouse documents for its
// mobile "Slow 4G" preset (RTT 150 ms, 1.6 Mbit/s down, 750 kbit/s up, CPU 4x),
// taken from memory of lighthouse-core/config/constants.js — a secondary source,
// not verified against a named version. It stands in for a slow municipal laptop
// on a poor connection; "none" is this machine as it is.
const PROFILES = {
  none: null,
  slow4g: { latency: 150, downKbps: 1.6 * 1024, upKbps: 750, cpu: 4 },
};

function parseArgs(argv) {
  const opts = { runs: 5, profile: "none", targets: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--runs") opts.runs = Number(argv[++i]);
    else if (a === "--profile") opts.profile = argv[++i];
    else if (a.includes("=")) {
      const [name, url] = a.split(/=(.*)/s);
      opts.targets.push({ name, url });
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!(opts.profile in PROFILES)) throw new Error(`profile must be one of ${Object.keys(PROFILES)}`);
  if (!opts.targets.length) throw new Error("give at least one name=url");
  if (!(opts.runs >= 1)) throw new Error("--runs must be >= 1");
  return opts;
}

// Runs in the page before its own scripts: watch for the first sized map canvas.
const PAGE_PROBE = `
  window.__bench = { mapCanvasMs: null };
  (function poll() {
    const c = [...document.querySelectorAll('.ol-viewport canvas')].find(c => c.width > 0 && c.height > 0);
    if (c) { window.__bench.mapCanvasMs = performance.now(); return; }
    requestAnimationFrame(poll);
  })();
`;

// Collected in the page once the network is idle.
const PAGE_COLLECT = `(() => {
  const res = performance.getEntriesByType('resource');
  const own = r => new URL(r.name).host === location.host;
  const isJs = r => /\\.m?js(\\?|$)/.test(new URL(r.name).pathname);
  const sum = (a, f) => a.reduce((s, r) => s + f(r), 0);
  const nav = performance.getEntriesByType('navigation')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  const ownRes = res.filter(own).concat(nav ? [nav] : []);
  const js = res.filter(r => own(r) && isJs(r));
  return {
    fcp_ms: fcp ? fcp.startTime : null,
    map_canvas_ms: window.__bench.mapCanvasMs,
    own_kB: sum(ownRes, r => r.transferSize) / 1024,
    js_kB: sum(js, r => r.transferSize) / 1024,
    js_parsed_kB: sum(js, r => r.decodedBodySize) / 1024,
    heap_MB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
  };
})()`;

async function measureOnce(browser, target, profile) {
  return withTab(browser, async (cdp) => {
    await cdp.send("Network.enable");
    await cdp.send("Page.enable");
    await cdp.send("Network.clearBrowserCache");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      ...VIEWPORT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (profile) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: profile.latency,
        downloadThroughput: (profile.downKbps * 1024) / 8, // bytes per second
        uploadThroughput: (profile.upKbps * 1024) / 8,
      });
    }
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_PROBE });

    const net = trackNetwork(cdp);
    const t0 = performance.now();
    await cdp.send("Page.navigate", { url: target.url });
    const settled = await waitForIdle(net, { since: t0, idleMs: IDLE_WINDOW_MS, timeoutMs: TIMEOUT_MS });
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: PAGE_COLLECT,
      returnByValue: true,
    });
    return {
      ...result.value,
      idle_ms: settled ? net.lastActivity - t0 : null,
      requests: net.requests,
      timed_out: !settled,
    };
  });
}

const COLUMNS = ["fcp_ms", "map_canvas_ms", "idle_ms", "own_kB", "js_kB", "js_parsed_kB", "requests", "heap_MB"];

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const browser = await launchBrowser();
  const host = os.hostname();
  const stamp = new Date().toISOString();
  fs.mkdirSync(path.dirname(RESULTS_CSV), { recursive: true });
  if (!fs.existsSync(RESULTS_CSV)) {
    fs.writeFileSync(
      RESULTS_CSV,
      ["timestamp", "machine", "browser", "profile", "target", "url", "run", ...COLUMNS, "timed_out"].join(",") + "\n"
    );
  }
  console.log(`machine ${host}, ${path.basename(browser.exe)}, profile ${opts.profile}, ${opts.runs} runs, cold cache`);
  try {
    const summary = [];
    for (const target of opts.targets) {
      const rows = [];
      // One warm-up load per target so the first measured run is not paying
      // for the browser's own start-up; it is not recorded.
      await measureOnce(browser, target, PROFILES[opts.profile]);
      for (let run = 1; run <= opts.runs; run++) {
        const r = await measureOnce(browser, target, PROFILES[opts.profile]);
        rows.push(r);
        const cells = [stamp, host, path.basename(browser.exe), opts.profile, target.name, target.url, run,
          ...COLUMNS.map((c) => (r[c] === null || r[c] === undefined ? "" : Math.round(r[c]))), r.timed_out];
        fs.appendFileSync(RESULTS_CSV, cells.join(",") + "\n");
      }
      const med = Object.fromEntries(COLUMNS.map((c) => [c, median(rows.map((r) => r[c]))]));
      summary.push({ target: target.name, ...Object.fromEntries(Object.entries(med).map(([k, v]) => [k, v === null ? "—" : Math.round(v)])) });
    }
    console.table(summary);
  } finally {
    browser.proc.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
