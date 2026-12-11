// run_sql.mjs — run one SQL file against the hajkigo database as hajkigo_app.
// Used by `npm run db:init` (db/schema.sql) and `npm run db:demo` (db/demo_data.sql),
// so IT staff need neither psql on PATH nor the superuser password for these steps.
// Usage: node tools/db/run_sql.mjs <file.sql>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const file = process.argv[2];
if (!file) throw new Error("usage: node tools/db/run_sql.mjs <file.sql>");
const url = process.env.HAJKIGO_DATABASE_URL;
if (!url) throw new Error("HAJKIGO_DATABASE_URL is not set (run tools/db/new_password.mjs first)");

const client = new pg.Client({ connectionString: url });
await client.connect();
const started = performance.now();
try {
  // A multi-statement simple query; the file manages its own transaction.
  await client.query(fs.readFileSync(path.resolve(ROOT, file), "utf8"));
} finally {
  await client.end();
}
console.log(`${file}: done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
