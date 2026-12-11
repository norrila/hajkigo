// serve_static.mjs — serve a built web app folder over HTTP with gzip, for the
// speed comparison between Origo and Hajk. Hajk's backend gzips its responses
// (express "compression"), so Origo is served the same way here; otherwise the
// comparison would measure the server, not the app.
//
// Also answers a single byte range (RFC 9110, section 14: "Range: bytes=a-b", "a-", "-n") with 206, as
// GitHub Pages and IIS do for static files, so a cloud-optimised GeoTIFF can be read from it (the static
// demo site, docs/static-site.md). Several ranges in one request get the whole file (200), which the
// RFC allows.
//
// Usage: node tools/bench/serve_static.mjs <folder> <port>   (port 0: any free port, printed)
// Stdlib only: node:http, node:fs, node:zlib.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [root, portText] = process.argv.slice(2);
if (!root || !portText) {
  console.error("usage: node serve_static.mjs <folder> <port>");
  process.exit(2);
}
const ROOT = path.resolve(root);
const PORT = Number(portText);
if (!fs.statSync(ROOT).isDirectory()) throw new Error(`not a folder: ${ROOT}`);

// Content types for what a built map client contains; anything else is sent
// as octet-stream rather than guessed.
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".geojson": "application/geo+json",
  ".pbf": "application/x-protobuf",
  ".tif": "image/tiff",
};
// Same rule as the npm "compression" package Hajk uses: text types only.
const COMPRESSIBLE = /^(text\/|application\/(json|geo\+json)|image\/svg)/;

const server = http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(ROOT, urlPath);
    // Refuse anything that resolves outside the served folder.
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end();
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      file = path.join(file, "index.html");
    }
    if (!fs.existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    const size = fs.statSync(file).size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range && (range[1] || range[2])) {
      // "-n" is the last n bytes; an end past the file is cut to its last byte.
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return;
      }
      res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    const gzip = COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
    res.writeHead(200, {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      ...(gzip ? { "Content-Encoding": "gzip" } : {}),
    });
    const stream = fs.createReadStream(file);
    (gzip ? stream.pipe(zlib.createGzip()) : stream).pipe(res);
  })
  .listen(PORT, () => console.log(`serving ${ROOT} on http://localhost:${server.address().port}`));
