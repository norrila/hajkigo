// service.test.mjs — the WinSW settings file tools/service/service.mjs writes: the program,
// script and folders it is given, XML-escaped, and refused when a path is relative (the
// service manager does not start in the repository folder).
// Run: npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceXml, SERVICE_ID } from "../tools/service/service.mjs";

const PATHS = {
  // String.raw keeps the backslashes as written.
  node: String.raw`C:\Program Files\Map & GIS\node\node.exe`,
  script: String.raw`C:\Program Files\Map & GIS\hajkigo\app\server\start.mjs`,
  workingDirectory: String.raw`C:\Program Files\Map & GIS\hajkigo`,
  logDirectory: String.raw`C:\Program Files\Map & GIS\hajkigo\service\logs`,
};

const element = (xml, name) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

test("the settings carry the given paths, escaped", () => {
  const xml = serviceXml(PATHS);
  assert.equal(element(xml, "id"), SERVICE_ID);
  assert.equal(unescape(element(xml, "executable")), PATHS.node);
  assert.equal(unescape(element(xml, "arguments")), `"${PATHS.script}"`); // quoted: the path has spaces
  assert.equal(unescape(element(xml, "workingdirectory")), PATHS.workingDirectory);
  assert.equal(unescape(element(xml, "logpath")), PATHS.logDirectory);
  assert.ok(!/&(?!amp;|quot;|apos;|lt;|gt;)/.test(xml), "a bare & left in the XML");
  assert.match(xml, /<onfailure action="restart" delay="\d+ sec"\/>/);
  assert.match(xml, /<log mode="roll-by-size">/);
});

test("a relative path is refused", () => {
  assert.throws(() => serviceXml({ ...PATHS, script: String.raw`app\server\start.mjs` }), /script must be an absolute path/);
});
