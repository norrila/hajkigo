# Running hajkigo as a Windows service

hajkigo runs as a service through WinSW v2.12.0 (MIT,
https://github.com/winsw/winsw/releases/tag/v2.12.0). WinSW is a small program that Windows' service manager
starts. It then starts `node app\server\start.mjs`, restarts it 10 s after a failure, and keeps rolling logs.
Settings are written by `tools\service\service.mjs`; nothing is hand-edited. origo-admin does the same
through the npm package node-windows, which carries an older WinSW (1.17) inside it; Hajk suggests PM2
(`docs/dependencies.md`).

## Install (once per machine)

1. Install hajkigo as in the README, and check `npm start` works.
2. Download **WinSW.NET461.exe** (655,872 bytes) from the release page above. It needs .NET Framework 4.6.1 or
   newer, which every supported Windows has. WinSW publishes no checksums; the tool prints the file's SHA-256, so
   record it and compare it on the next machine.
3. In an ordinary PowerShell window:
   `& "C:\Program Files\nodejs\node.exe" "<repo>\tools\service\service.mjs" "<downloads>\WinSW.NET461.exe"`
   This writes `<repo>\service\hajkigo-service.exe` and `hajkigo-service.xml` (git-ignored).
4. In a PowerShell window opened with **Run as administrator**, run the `install` and `start` commands the tool
   printed. The service is called `hajkigo` and starts automatically with Windows.
5. Open http://127.0.0.1:8080/. Then stop the service once (`& "<repo>\service\hajkigo-service.exe" stop`) and
   check `service\logs\hajkigo-service.out.log` ends with `hajkigo: SIGINT, stopping N workers`, and that
   `hajkigo-service.err.log` has no "did not stop in time". That checks the clean stop, which no automated test can do (see below).

## What it does

- **Account**: Local System, WinSW's default. That account has no mapped drive letters: the repository must be on
  a local disk, not a mapped network share.
- **Settings**: `.env` in the repository folder, read by `start.mjs` as with `npm start`.
- **Stop**: WinSW sends Ctrl+C, which Node sees as SIGINT, and kills the process after 15 s. `start.mjs` tells
  each worker to stop taking connections, finish its requests and close its database pool. It exits within
  10 s (`STOP_TIMEOUT_MS`, `app/server/shares.mjs`). The worker side is tested (`test/stop.test.mjs`); the
  launcher's Ctrl+C is not, because Node cannot send a console Ctrl+C to a child on Windows.
- **Failure**: a worker that dies is replaced by `start.mjs`. If one dies before it was ready (database down,
  bad settings), `start.mjs` exits 1 and WinSW restarts the whole service 10 s later. The failure count resets
  after an hour.
- **Logs**: `service\logs\`, 10 MB per file, 8 files kept.
- **Update**: `stop`, `git pull`, `npm ci`, `npm run build`, `start`. Re-run the tool only if Node or the folder
  moved.
- **Remove**: `stop`, then `uninstall`, elevated.
