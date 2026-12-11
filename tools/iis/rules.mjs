// rules.mjs — the service rules in tools/iis/web.config, read so the test sign-in proxy
// (tools/signin/dev_proxy.mjs) and the tests pass on exactly the paths IIS does, from one list.
// Every rule except the catch-all "hajkigo" is a service rule. Its <match url> is matched, as IIS
// does, against the path without its leading "/" and without the query string (URL Rewrite,
// "Accessing URL parts from a rewrite rule":
// https://learn.microsoft.com/iis/extensions/url-rewrite-module/url-rewrite-module-configuration-reference).
// IIS matches case-insensitively by default (ignoreCase="true"), so the RegExp gets the "i" flag.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WEB_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), "web.config");
const CATCH_ALL = "hajkigo";

// [{ name, match: RegExp }] for each service rule; throws when the file has none or a rule is unreadable.
export function serviceRules(file = WEB_CONFIG) {
  const xml = fs.readFileSync(file, "utf8");
  const rules = [...xml.matchAll(/<rule\s+name="([^"]+)"[^>]*>\s*<match\s+url="([^"]+)"/g)]
    .filter(([, name]) => name !== CATCH_ALL)
    .map(([, name, url]) => ({ name, match: new RegExp(url, "i") }));
  if (!rules.length) throw new Error(`${file}: no service rule before the "${CATCH_ALL}" rule`);
  return rules;
}

// Would IIS pass this request path (with or without query) to a service?
export const isServicePath = (rules, urlPath) => {
  const p = urlPath.split(/[?#]/)[0].replace(/^\//, "");
  return rules.some((r) => r.match.test(p));
};
