# Dependencies beside Hajk and Origo

What each needs installed and what it pulls in from npm. hajkigo's own full list, with licences, is
`THIRD-PARTY.md`. Counted 2026-11-16 from the lock files under `upstream/` (the versions kept there,
not necessarily each project's latest release).

## What has to be installed on the server

| Need | Hajk | Origo | origo-admin | hajkigo |
|---|---|---|---|---|
| Runtime | Node.js ≥22 (`apps/backend/package.json` `engines`) | none: static files on any web server | Node.js (Next.js client, Express server) | Node.js ≥22 |
| Database | none: settings are JSON files (`apps/backend/App_Data`) | none | MongoDB (`server` `mongodb`, `mongoose`) | PostgreSQL with PostGIS |
| Map server | any WMS/WFS/WMTS (GeoServer, QGIS Server) | any WMS/WFS/WMTS | — | GeoServer with GeoWebCache for WMS/WFS/WMTS layers; its own vector tiles from PostGIS |
| Running as a Windows service | "Optionally, install PM2" (`apps/backend/README.md`) | not needed | `node-windows` 0.1.14 (below) | WinSW 2.12.0, set up by `tools/service/service.mjs` |
| In front | IIS, for its Active Directory sign-in (`backend/.env.example`) | IIS or any web server | Docker Compose with an OIDC identity provider (`README.md`) | optional IIS (`docs/iis.md`) |

## npm packages

"Installed" is every entry in the lock file; "runtime" leaves out those marked as development only.

| Part | Direct dependencies | Installed | Runtime | Licence flags in the lock file |
|---|---|---|---|---|
| hajkigo (viewer, admin, server) | 3 (+1 build) | 61 | 34 | none (all MIT, ISC, BSD, Apache-2.0, CC0) |
| Hajk backend | 16 | 371 | 212 | 62 entries with no licence field (not checked) |
| Hajk client | 42 | 657 | 348 | **intro.js 7.2.0: AGPL-3.0**; jszip 3.10.1: MIT or GPL-3.0 (MIT can be chosen) |
| Hajk admin | 21 | 1,848 | 1,844 | lock file v2: 1,686 entries with no licence field (not checked); `react-scripts` is a runtime dependency there, so nearly all count as runtime |
| Origo | 12 | 723 | 58 | rgbcolor 1.0.1: "MIT OR SEE LICENSE IN FEEL-FREE.md"; 17 entries with no licence field (not checked) |
| origo-admin client | 30 | 383 | 379 | 365 entries with no licence field (not checked) |
| origo-admin server | 41 | 364 | 339 | 240 entries with no licence field (not checked) |

intro.js 7.2.0 (Hajk's guided tour) is AGPL-3.0 or a paid commercial licence: its installed
`license.md` says a commercial project "would need to get a commercial license", and its
`package.json` says `AGPL-3.0` (both read 2026-11-16). hajkigo has no guided tour and no such
dependency; under the project's licensing rule one could not be added.

## The Windows service, three ways

origo-admin installs its service through `node-windows` 0.1.14 (`client/` and `server/`
`installation/tasks/create_windowsservice_*.js`). Installed into a scratch folder on 2026-11-16
(`npm install --ignore-scripts node-windows@0.1.14`, nothing run), it contains:

| File or package | Version | Note |
|---|---|---|
| `bin/winsw/winsw.exe` | WinSW 1.17.0.0 (file version), 59,392 bytes, SHA-256 `5859B114D96800A2B98EF9D19EAA573A786A422DAD324547EF25BE181389DF01` | runs on .NET 2.0 or 4.0 (`winsw.exe.config`) |
| `bin/sudowin/sudo.exe` | Sudowin 0.4.2.0 | asks for elevation when installing |
| optimist, minimist, wordwrap, xml | 0.6.1, 0.0.10, 0.0.3, 0.0.12 | `npm audit`: 3 critical (minimist ≤0.2.3, prototype pollution, GHSA-vh95-rmgr-6w4m and GHSA-xvch-5gv4-984h); the fix is node-windows 1.0.0-beta.8 |

So node-windows is WinSW underneath, an older one. hajkigo uses WinSW directly, pinned to 2.12.0 and
downloaded by whoever installs, with no npm package between. PM2, which Hajk's README suggests, does
not register a Windows service by itself; an add-on is needed for that (recalled, not checked).
