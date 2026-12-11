// cdp.mjs — the headless-browser plumbing shared by the browser benches
// (load_bench.mjs, interact_bench.mjs): start Chrome or Edge, talk the Chrome
// DevTools Protocol over one WebSocket, open and close tabs, take medians.
//
// Stdlib only (Node >= 22: global WebSocket, fetch). The protocol calls are the
// Chrome DevTools Protocol, https://chromedevtools.github.io/devtools-protocol/ (tip-of-tree).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Browser candidates on Windows; first one present is used.
export const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];
// A common office-laptop screen; layout and therefore map tile count depend on it.
export const VIEWPORT = { width: 1366, height: 768 };

// Start the browser and return the browser-level DevTools port.
export async function launchBrowser() {
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (!exe) throw new Error(`no Chromium browser found; looked in ${BROWSERS.join(", ")}`);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "hajkigo-bench-"));
  const proc = spawn(
    exe,
    [
      "--headless=new",
      "--remote-debugging-port=0", // 0 = pick a free port, written to DevToolsActivePort
      `--user-data-dir=${profileDir}`,
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--enable-precise-memory-info",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  const portFile = path.join(profileDir, "DevToolsActivePort");
  const started = Date.now();
  while (!fs.existsSync(portFile) || fs.readFileSync(portFile, "utf8").split("\n").length < 2) {
    if (Date.now() - started > 15000) throw new Error(`browser did not start: ${exe}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const [port] = fs.readFileSync(portFile, "utf8").split("\n");
  return { exe, proc, port: Number(port), profileDir };
}

// Minimal DevTools Protocol client over one WebSocket.
export function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(`${msg.error.message} (${msg.error.code})`)) : res(msg.result);
      } else if (msg.method) listeners.forEach((fn) => fn(msg));
    };
    ws.onerror = reject;
    ws.onopen = () =>
      resolve({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          }),
        on: (fn) => listeners.push(fn),
        close: () => ws.close(),
      });
  });
}

// Open a blank tab, hand its DevTools client to fn, and always close the tab.
export async function withTab(browser, fn) {
  const created = await (
    await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`, { method: "PUT" })
  ).json();
  const cdp = await connect(created.webSocketDebuggerUrl);
  try {
    return await fn(cdp);
  } finally {
    cdp.close();
    await fetch(`http://127.0.0.1:${browser.port}/json/close/${created.id}`);
  }
}

// Count requests in flight, so a caller can wait for the network to fall silent.
// lastActivity is the performance.now() of the latest request start or end.
// log keeps every request: { url, type (CDP resource type: "Image", "Fetch", "XHR", ...), start, end, bytes, failed }.
export function trackNetwork(cdp) {
  const net = { inflight: new Set(), requests: 0, lastActivity: 0, log: new Map() };
  cdp.on(({ method, params }) => {
    if (method === "Network.requestWillBeSent") {
      // A redirect reuses the requestId; keep the first start.
      if (!net.log.has(params.requestId)) {
        net.log.set(params.requestId, { url: params.request.url, type: params.type, start: performance.now(), end: null, bytes: 0, failed: false });
        net.requests++;
      }
      net.inflight.add(params.requestId);
      net.lastActivity = performance.now();
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      const r = net.log.get(params.requestId);
      if (r) Object.assign(r, { end: performance.now(), bytes: params.encodedDataLength ?? 0, failed: method === "Network.loadingFailed" });
      net.inflight.delete(params.requestId);
      net.lastActivity = performance.now();
    }
  });
  return net;
}

// Resolve once nothing is in flight and nothing happened for idleMs after `since`;
// returns false on timeout. A request that started before `since` still counts as in flight.
export async function waitForIdle(net, { since, idleMs, timeoutMs }) {
  for (;;) {
    await new Promise((r) => setTimeout(r, 50));
    const now = performance.now();
    if (net.inflight.size === 0 && now - Math.max(net.lastActivity, since) >= idleMs) return true;
    if (now - since > timeoutMs) return false;
  }
}

export const median = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
