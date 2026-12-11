// service.mjs — prepares hajkigo to run as a Windows service, using WinSW v2.12.0
// (https://github.com/winsw/winsw/releases/tag/v2.12.0, MIT). WinSW is a small program
// that Windows' service manager starts. It starts `node app\server\start.mjs`, restarts it if
// it fails, and writes its output to rolling log files.
//
// You download WinSW yourself: WinSW.NET461.exe from that release page, which needs .NET
// Framework 4.6.1, part of every supported Windows. This tool then:
//   1. copies it to service\hajkigo-service.exe (git-ignored; WinSW finds its settings file by
//      taking the exe's own name with .xml, so the two names must match);
//   2. writes service\hajkigo-service.xml with this machine's paths;
//   3. prints the file's SHA-256 (WinSW publishes no checksums, so record it and compare it
//      on the next machine) and the commands to install and start the service.
// Installing the service needs an elevated window, so the tool only prints those commands.
//
// Run:  node tools\service\service.mjs C:\Users\you\Downloads\WinSW.NET461.exe

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVICE_DIR = path.join(ROOT, "service");
const SERVICE_NAME = "hajkigo-service"; // the exe and xml base name
export const SERVICE_ID = "hajkigo"; // the name in `sc query hajkigo` and Services
// WinSW's own default for stoptimeout (15 s); start.mjs stops its workers within
// STOP_TIMEOUT_MS (10 s) of the Ctrl+C WinSW sends, so this leaves a margin.
const STOP_TIMEOUT = "15 sec";
// Restart after a failure: WinSW repeats the last <onfailure> for every further failure.
// Ten seconds lets a database that is itself restarting come back first; a worker that
// cannot start makes start.mjs exit 1, which counts as a failure.
const RESTART_DELAY = "10 sec";
// After an hour with no failure the failure count starts from zero again.
const RESET_FAILURE = "1 hour";
// Log rolling: in KB and number of files kept, WinSW's own defaults (10 MB, 8 files).
const LOG_SIZE_KB = 10240;
const LOG_FILES_KEPT = 8;

const xmlEscape = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

// The WinSW settings file. Element names from WinSW v2.12.0's doc/xmlConfigFile.md and
// doc/loggingAndErrorReporting.md. Paths are given whole, so nothing depends on
// the folder the service manager starts WinSW in.
export function serviceXml({ node, script, workingDirectory, logDirectory }) {
  for (const [name, value] of Object.entries({ node, script, workingDirectory, logDirectory })) {
    if (!value || !path.isAbsolute(value)) throw new Error(`${name} must be an absolute path, got ${value}`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by tools\\service\\service.mjs; run it again rather than editing this. -->
<service>
  <id>${SERVICE_ID}</id>
  <name>hajkigo</name>
  <description>hajkigo web map (Node.js, app\\server\\start.mjs)</description>
  <executable>${xmlEscape(node)}</executable>
  <arguments>"${xmlEscape(script)}"</arguments>
  <workingdirectory>${xmlEscape(workingDirectory)}</workingdirectory>
  <startmode>Automatic</startmode>
  <stoptimeout>${STOP_TIMEOUT}</stoptimeout>
  <onfailure action="restart" delay="${RESTART_DELAY}"/>
  <resetfailure>${RESET_FAILURE}</resetfailure>
  <logpath>${xmlEscape(logDirectory)}</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>${LOG_SIZE_KB}</sizeThreshold>
    <keepFiles>${LOG_FILES_KEPT}</keepFiles>
  </log>
</service>
`;
}

function main(winswPath) {
  if (!winswPath) throw new Error("give the path of the WinSW.NET461.exe you downloaded");
  if (!fs.existsSync(winswPath)) throw new Error(`no file at ${winswPath}`);
  if (!fs.existsSync(path.join(ROOT, ".env"))) throw new Error(`no .env in ${ROOT}: install hajkigo first (README)`);
  fs.mkdirSync(SERVICE_DIR, { recursive: true });
  const exe = path.join(SERVICE_DIR, `${SERVICE_NAME}.exe`);
  fs.copyFileSync(winswPath, exe);
  const xml = serviceXml({
    node: process.execPath, // the Node that runs this tool runs the service
    script: path.join(ROOT, "app", "server", "start.mjs"),
    workingDirectory: ROOT,
    logDirectory: path.join(SERVICE_DIR, "logs"),
  });
  fs.writeFileSync(path.join(SERVICE_DIR, `${SERVICE_NAME}.xml`), xml);
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(exe)).digest("hex");
  console.log(`Wrote ${exe} and ${SERVICE_NAME}.xml beside it.
WinSW SHA-256: ${sha256}

In a PowerShell window opened with "Run as administrator":
  & "${exe}" install
  & "${exe}" start
  & "${exe}" status

Logs: ${path.join(SERVICE_DIR, "logs")}. To remove: & "${exe}" stop, then & "${exe}" uninstall.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2]);
