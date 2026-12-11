// export_public.mjs — copy the committed tree (HEAD) into another folder for the public repository,
// leaving out what is development-only or private to this copy. The public repository has its own
// history: commit the copy there.
// Usage: node tools/release/export_public.mjs <empty or new folder outside this repository>
// Then, in that folder: git add -A, commit, and run the checks in docs/static-site.md.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Development-only or private: the Hajk/Origo copies with their history (their own repositories are
// public), the AI assistant's settings and working rules, and the dated decisions log.
export const PRIVATE_PATHS = ["upstream", "CLAUDE.md", ".claude", ".ignore", ".mcp.json", "docs/decisions"];

export const isPrivate = (file) => PRIVATE_PATHS.some((p) => file === p || file.startsWith(`${p}/`));

function main(target) {
  if (!target) throw new Error("usage: node tools/release/export_public.mjs <folder>");
  const out = path.resolve(target);
  if (out === ROOT || out.startsWith(ROOT + path.sep)) throw new Error("the folder must be outside this repository");
  if (fs.existsSync(out) && fs.readdirSync(out).some((f) => f !== ".git"))
    throw new Error(`${out} is not empty (a .git folder alone is allowed): nothing is overwritten`);
  // Tracked files at HEAD only: nothing uncommitted, nothing git-ignored (.env, db/local) can leak.
  const files = execFileSync("git", ["ls-tree", "-r", "--name-only", "-z", "HEAD"], { cwd: ROOT, maxBuffer: 1 << 28 })
    .toString("utf8").split("\0").filter(Boolean).filter((f) => !isPrivate(f));
  for (const f of files) {
    const blob = execFileSync("git", ["show", `HEAD:${f}`], { cwd: ROOT, maxBuffer: 1 << 28 });
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
    fs.writeFileSync(path.join(out, f), blob);
  }
  console.log(`${files.length} files from HEAD into ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2]);
