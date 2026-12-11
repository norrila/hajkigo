// new_password.mjs — generate the password for hajkigo's database role and
// write it to the two places that need it, so nobody types or sees it:
//   db/local/app_password.psql   read by db/create_database.sql (\ir)
//   .env                          read by the server (HAJKIGO_DATABASE_URL)
// Both are git-ignored. Refuses to overwrite an existing password.
// Usage: node tools/db/new_password.mjs

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PSQL_FILE = path.join(ROOT, "db", "local", "app_password.psql");
const ENV_FILE = path.join(ROOT, ".env");
// The server's defaults; the database itself is created by create_database.sql.
const DB = { host: "127.0.0.1", port: 5432, name: "hajkigo", user: "hajkigo_app" };

if (fs.existsSync(PSQL_FILE)) {
  throw new Error(`${PSQL_FILE} exists — delete it (and the role) first to make a new password`);
}
// base64url: no quotes or backslashes, so it is safe inside SQL and a URL.
const password = crypto.randomBytes(24).toString("base64url");

fs.mkdirSync(path.dirname(PSQL_FILE), { recursive: true });
fs.writeFileSync(PSQL_FILE, `\\set app_password '${password}'\n`);

const url = `postgres://${DB.user}:${password}@${DB.host}:${DB.port}/${DB.name}`;
const env = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
if (/^HAJKIGO_DATABASE_URL=/m.test(env)) {
  throw new Error(`${ENV_FILE} already has HAJKIGO_DATABASE_URL — remove it first`);
}
fs.writeFileSync(ENV_FILE, env + (env && !env.endsWith("\n") ? "\n" : "") + `HAJKIGO_DATABASE_URL=${url}\n`);
console.log(`wrote ${path.relative(ROOT, PSQL_FILE)} and HAJKIGO_DATABASE_URL in .env`);
