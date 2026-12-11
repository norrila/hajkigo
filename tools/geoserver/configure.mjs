// configure.mjs — prepare an unpacked GeoServer "platform independent binary"
// for hajkigo's comparison setup (docs/geoserver.md), so nobody types or sees
// its admin password:
//   - Jetty listens on GEOSERVER_HOST:GEOSERVER_PORT (start.ini), not 0.0.0.0:8080
//     (8080 is hajkigo's own default port)
//   - CORS on (GET, HEAD, OPTIONS, POST from any origin, no credentials), by uncommenting the
//     Jetty filter GeoServer ships in WEB-INF/web.xml (user manual, Installation >
//     "Enable CORS": https://docs.geoserver.org/2.28.x/en/user/production/container.html#enable-cors),
//     so viewers on other ports can draw its tiles with crossOrigin "anonymous".
//     Writes stay behind the admin password (POST is for WFS GetFeature bodies, as Hajk sends them).
//   - a random admin password is written to .env (GEOSERVER_ADMIN_PASSWORD, git-ignored)
//     and to GeoServer's users.xml with the "plain:" prefix, which GeoServer
//     re-encodes with its own digest the next time it starts
//     (GeoServer user manual, Security > Passwords > "Plain text", and
//     "Resetting the admin password": https://docs.geoserver.org/2.28.x/en/user/security/passwd.html)
// Run with GeoServer stopped. Safe to run again: an existing password in .env is kept.
// Usage: node tools/geoserver/configure.mjs <geoserver folder>

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENV_FILE = path.join(ROOT, ".env");
// Local only: the comparison server is for this machine's benchmarks, not for outside parties yet.
const HOST = "127.0.0.1";
// Not 8085: Windows reserves it on the test machine (netsh interface ipv4 show excludedportrange).
const PORT = 8090;

const home = process.argv[2];
if (!home) throw new Error("usage: node tools/geoserver/configure.mjs <geoserver folder>");
const startIni = path.join(home, "start.ini");
const webXml = path.join(home, "webapps", "geoserver", "WEB-INF", "web.xml");
const usersXml = path.join(home, "data_dir", "security", "usergroup", "default", "users.xml");
for (const f of [startIni, webXml, usersXml]) if (!fs.existsSync(f)) throw new Error(`not a GeoServer binary folder: ${f} missing`);

// Replace one "key=value" line of start.ini; fail if the key is not there exactly once.
function setIni(text, key, value) {
  const re = new RegExp(`^#?\\s*${key.replaceAll(".", "\\.")}=.*$`, "gm");
  const hits = text.match(re) ?? [];
  if (hits.length > 1) throw new Error(`start.ini has ${hits.length} lines for ${key}`);
  return hits.length ? text.replace(re, `${key}=${value}`) : text.replace(/^--module=http$/m, `--module=http\n${key}=${value}`);
}
let ini = fs.readFileSync(startIni, "utf8");
ini = setIni(ini, "jetty.http.port", PORT);
ini = setIni(ini, "jetty.http.host", HOST);
fs.writeFileSync(startIni, ini);

// CORS: GeoServer ships the Jetty filter and its mapping commented out. Uncomment both.
// Each regex: an opening "<!--" on its own line, then the block (captured), then "-->".
const JETTY_FILTER_BLOCK = String.raw`<filter>\s*<filter-name>cross-origin<\/filter-name>\s*<filter-class>org\.eclipse\.jetty\.servlets\.CrossOriginFilter<\/filter-class>[\s\S]*?<\/filter>`;
const CORS_FILTER_COMMENTED = new RegExp(String.raw`<!--\s*\n(\s*${JETTY_FILTER_BLOCK})\s*-->`);
const CORS_FILTER_LIVE = new RegExp(JETTY_FILTER_BLOCK);
const CORS_MAPPING = /<!--\s*\n(\s*<filter-mapping>\s*<filter-name>cross-origin<\/filter-name>[\s\S]*?<\/filter-mapping>)\s*-->/;
// POST too: Hajk's search sends WFS GetFeature as a POST body. That cannot write: writes need the ADMIN role
// (data_dir/security/layers.properties "*.*.w=ADMIN,GROUP_ADMIN"; REST likewise, rest.properties).
const CORS_METHODS = "GET,HEAD,OPTIONS,POST";
// Credentials off: Jetty's default is on, which would let any page send a signed-in admin's session
// cookie with a cross-origin POST. Viewers read public maps and need no cookie.
// Seen 2026-11-13 on GeoServer 2.28.6 (Jetty 10.0.25, CrossOriginFilter): with allowCredentials unset, a
// preflight from any origin got "Access-Control-Allow-Origin: <that origin>" and "...-Allow-Credentials: true".
const CORS_PARAMS = { allowedMethods: CORS_METHODS, allowCredentials: "false" };
let web = fs.readFileSync(webXml, "utf8");
if (!web.includes("<filter-class>org.eclipse.jetty.servlets.CrossOriginFilter</filter-class>")) throw new Error(`${webXml}: no Jetty CORS filter`);
web = web.replace(CORS_FILTER_COMMENTED, "$1").replace(CORS_MAPPING, "$1");
// Set each parameter on the now-live filter, also when an earlier run uncommented it with other values.
web = web.replace(CORS_FILTER_LIVE, (block) => {
  for (const [name, value] of Object.entries(CORS_PARAMS)) {
    const param = new RegExp(String.raw`(<param-name>${name}<\/param-name>\s*<param-value>)[^<]*`);
    block = param.test(block) ? block.replace(param, `$1${value}`)
      : block.replace("</filter>", `  <init-param>\n         <param-name>${name}</param-name>\n         <param-value>${value}</param-value>\n       </init-param>\n     </filter>`);
  }
  return block;
});
// Both must now be live: a filter without its mapping (or the reverse) does nothing or stops GeoServer starting.
const live = web.replace(/<!--[\s\S]*?-->/g, "");
const liveFilter = live.match(CORS_FILTER_LIVE)?.[0] ?? "";
if (!/<filter-mapping>\s*<filter-name>cross-origin/.test(live) || !Object.entries(CORS_PARAMS).every(([name, value]) =>
    new RegExp(String.raw`<param-name>${name}<\/param-name>\s*<param-value>${value}<\/param-value>`).test(liveFilter)))
  throw new Error(`${webXml}: could not enable CORS with ${JSON.stringify(CORS_PARAMS)}`);
fs.writeFileSync(webXml, web);

const env = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
if (/^GEOSERVER_ADMIN_PASSWORD=/m.test(env)) {
  console.log(`GeoServer set to http://${HOST}:${PORT}/geoserver, CORS on; admin password kept (already in .env)`);
  process.exit(0);
}
// base64url: no quotes, ampersands or angle brackets, so it is safe inside XML and an HTTP header.
const password = crypto.randomBytes(24).toString("base64url");

const users = fs.readFileSync(usersXml, "utf8");
const adminRe = /(<user\b[^>]*\bname="admin"[^>]*\bpassword=")[^"]*(")/;
if (!adminRe.test(users)) throw new Error(`${usersXml} has no admin user`);
fs.writeFileSync(usersXml, users.replace(adminRe, `$1plain:${password}$2`));

fs.writeFileSync(ENV_FILE, env + (env && !env.endsWith("\n") ? "\n" : "") +
  `GEOSERVER_URL=http://${HOST}:${PORT}/geoserver\nGEOSERVER_ADMIN_PASSWORD=${password}\n`);
console.log(`GeoServer set to http://${HOST}:${PORT}/geoserver; CORS on; admin password written to .env and users.xml`);
