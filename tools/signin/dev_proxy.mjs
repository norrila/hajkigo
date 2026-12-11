// dev_proxy.mjs — a stand-in for IIS Windows authentication, to try sign-in and groups on
// this machine without IIS. FOR TESTING ONLY: anyone who can open the page can be anyone,
// with no password. Never run it where other people can reach it.
//
// It does what the IIS rule in docs/iis.md does: it sits in front of hajkigo and tells it,
// in a trusted header, who is signed in (docs/sign-in.md). Here the name is picked on a
// page (/_signin) and kept in a cookie instead of coming from Windows.
//
//   node tools/signin/dev_proxy.mjs
//   then open http://127.0.0.1:8081/_signin
//
// It starts its own hajkigo (app/server/main.mjs, one process) on HAJKIGO_DEV_UPSTREAM_PORT
// with HAJKIGO_AUTH=header, so a hajkigo already running on 8080 is left alone.
// Settings (environment; they win over .env, since process.loadEnvFile does not overwrite):
//   HAJKIGO_DEV_PROXY_PORT     the proxy's port (default 8081)
//   HAJKIGO_DEV_UPSTREAM_PORT  its hajkigo's port (default 8082)
//   HAJKIGO_ADMIN_GROUPS       groups that may use the admin (default gis-admin, as the demo data)
//   HAJKIGO_PUBLIC_URLS        (.env) each public path in it is passed on to its internal address, as
//                              the IIS rules in tools/iis/web.config do, e.g. /geoserver → GeoServer
// Groups come from config.user_group (admin → Grupper); the proxy sends none, as IIS sends none.

import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { authSettings, AUTH_HEADER, USER_NAME } from "../../app/server/access.mjs";
import { parsePublicUrls, underPrefix } from "../../app/server/layers.mjs";
import { serviceRules, isServicePath } from "../iis/rules.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
// Only path-form public addresses are served here; a full http(s) one is served by whoever owns it.
const SERVICES = parsePublicUrls(process.env.HAJKIGO_PUBLIC_URLS).filter(([, to]) => to.startsWith("/"));
// ...and only on the paths IIS passes on (tools/iis/web.config), so a test here sees what a phone sees.
const SERVICE_RULES = serviceRules();
// Both ports only on this machine: the proxy trusts whoever reaches it.
const HOST = "127.0.0.1";
const PROXY_PORT = Number(process.env.HAJKIGO_DEV_PROXY_PORT ?? 8081);
const UPSTREAM_PORT = Number(process.env.HAJKIGO_DEV_UPSTREAM_PORT ?? 8082);
const COOKIE = "hajkigo_dev_user";
const SIGNIN = "/_signin";
const SIGNOUT = "/_signout";

const upstreamEnv = {
  ...process.env,
  HAJKIGO_HOST: HOST,
  HAJKIGO_PORT: String(UPSTREAM_PORT),
  HAJKIGO_AUTH: AUTH_HEADER,
  HAJKIGO_AUTH_TRUSTED_IPS: HOST,
  HAJKIGO_ADMIN_GROUPS: process.env.HAJKIGO_ADMIN_GROUPS ?? "gis-admin",
};
// The same header names hajkigo will read, from the same function.
const { userHeader, groupHeader } = authSettings(upstreamEnv);
// Headers a browser must never get through to hajkigo: the identity, and the proxy headers
// hajkigo uses to tell a proxied request from one made on this machine.
const STRIPPED = [userHeader, groupHeader, "forwarded", "x-forwarded-for", "x-forwarded-host",
  "x-forwarded-proto", "x-original-url", "x-rewrite-url"];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cookieUser = (req) => {
  const m = (req.headers.cookie ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  const name = m ? decodeURIComponent(m[1]) : null;
  return name && USER_NAME.test(name) ? name : null;
};

function signinPage(res, current, error) {
  res.writeHead(error ? 400 : 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(`<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Testinloggning</title>
<style>:root{color-scheme:light dark;font:16px system-ui,sans-serif}body{max-width:34rem;margin:2rem auto;padding:0 1rem}
input,button{font:inherit;padding:.4rem .6rem}.warn{border-left:4px solid #E69F00;padding:.5rem 1rem}</style>
<h1>Testinloggning</h1>
<p class="warn">Bara för test på den här datorn: inget lösenord, vem som helst kan bli vem som helst.</p>
<p>Inloggad: <strong>${current ? esc(current) : "ingen (anonym)"}</strong></p>
${error ? `<p role="alert">${esc(error)}</p>` : ""}
<form method="post" action="${SIGNIN}"><label for="n">Användarnamn</label>
<input id="n" name="user" required pattern="[A-Za-z0-9._\\-]{1,104}" autofocus> <button>Logga in</button></form>
<p>Demoanvändare: anna (plan), per (gis-admin). Grupper sätts i admin → Grupper.</p>
<p><a href="/">Kartan</a> · <a href="/admin">Admin</a> · <a href="${SIGNOUT}">Logga ut</a></p></html>`);
}

function redirect(res, to, cookie) {
  res.writeHead(303, { location: to, "set-cookie": cookie, "cache-control": "no-store" });
  res.end();
}

const server = http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p === SIGNIN && req.method === "POST") {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const name = new URLSearchParams(body).get("user")?.trim() ?? "";
      if (!USER_NAME.test(name)) return signinPage(res, cookieUser(req), "Ogiltigt namn: bokstäver, siffror, . _ eller -.");
      redirect(res, "/", `${COOKIE}=${encodeURIComponent(name)}; Path=/; HttpOnly; SameSite=Lax`);
    });
    return;
  }
  if (p === SIGNIN) return signinPage(res, cookieUser(req));
  if (p === SIGNOUT) return redirect(res, SIGNIN, `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);

  const headers = { ...req.headers };
  for (const h of STRIPPED) delete headers[h];
  // A service under a public path (GeoServer): passed on as it came, no identity added.
  const service = SERVICES.find(([, to]) => underPrefix(req.url, to));
  if (service && !isServicePath(SERVICE_RULES, req.url)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Not served through the proxy (tools/iis/web.config)");
  }
  if (service) {
    const target = new URL(service[0] + req.url.slice(service[1].length));
    return forward(req, res, target, { ...headers, host: target.host });
  }
  const user = cookieUser(req);
  if (user) headers[userHeader] = user;
  headers["x-forwarded-for"] = req.socket.remoteAddress; // as IIS ARR adds it
  forward(req, res, new URL(req.url, `http://${HOST}:${UPSTREAM_PORT}`), headers);
});

// Pass req on to target and its answer back; 502 with the reason when target does not answer.
function forward(req, res, target, headers) {
  const up = http.request(target, { method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", (e) => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end(`${target.origin} did not answer: ${e.message}`);
  });
  req.pipe(up);
}

const child = spawn(process.execPath, [path.join(ROOT, "app", "server", "main.mjs")], { env: upstreamEnv, stdio: "inherit" });
child.on("exit", (code) => {
  console.error(`hajkigo exited (${code}); stopping the proxy`);
  process.exit(code ?? 1);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { child.kill(); process.exit(0); });

server.listen(PROXY_PORT, HOST, () => {
  console.log(`TEST sign-in proxy on http://${HOST}:${PROXY_PORT}${SIGNIN} → hajkigo on ${UPSTREAM_PORT} (never for production)`);
});
