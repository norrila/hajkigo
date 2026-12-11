# Sign-in and access per map, layer and tool

Parity gap 6 in `feature-parity.md`. Built 2026-11-16 (`app/server/access.mjs`, `test/access.test.mjs`).
The decisions recommended on 2026-11-13 were taken as written; how they came out is below.

## What Hajk and Origo do

- **Hajk** has no login form. A reverse proxy in front of it (IIS with Windows authentication, typically) signs the
  user in and passes the user name in a trusted header, `AD_TRUSTED_HEADER` (default `X-Control-Header`). The header
  is believed only from `AD_TRUSTED_PROXY_IPS` (`upstream/hajk/apps/backend/.env.example`, lines 161–215).
  - Groups come from an LDAP lookup in AD (`AD_URL`, `AD_BASE_DN`, a service account), or from a second header,
    `AD_TRUSTED_GROUP_HEADER` (`server/apis/v2/services/adgroupheader.service.js`).
  - A map, its layers and its tools carry `visibleForGroups`. The map's config is "washed" per user before it is sent:
    `getMapConfig`, `washMapConfig` in `server/apis/v2/services/config.service.js`.
  - With AD off, Hajk sends the whole config to everyone (`getMapConfig`, "AD auth disabled"). With AD on and no
    user name, it refuses the map. With an empty `AD_TRUSTED_PROXY_IPS` it logs a warning and trusts every address.
  - Not checked: whether Hajk's proxies also refuse a hidden layer's data when it is asked for directly.
- **Origo**: the viewer has no access control. The separate `origo-admin` signs in with OIDC.

## hajkigo

**Identity** comes from a header set by the sign-in proxy, as in Hajk. hajkigo never sees a password.

| Setting | Default | Meaning |
|---|---|---|
| `HAJKIGO_AUTH` | `off` | `header` turns sign-in on |
| `HAJKIGO_AUTH_TRUSTED_IPS` | — | the proxy's address(es) as hajkigo sees them; comma list; **required** with `header` |
| `HAJKIGO_AUTH_USER_HEADER` | `X-Control-Header` | the user name; `DOMAIN\` in front is dropped |
| `HAJKIGO_AUTH_GROUP_HEADER` | `X-Control-Group-Header` | groups, comma list (optional) |
| `HAJKIGO_ADMIN_GROUPS` | — | members may use the admin through the proxy; none set = nobody |

- The user header is believed only from a trusted address. From anywhere else it answers **403**, since naming a
  user there is an attempt to be that user.
- **Groups** are those the proxy sends plus those kept in `config.user_group` (user name, group name). IIS Windows
  authentication sends a name but no groups, so with IIS alone the table is where groups live. There is no LDAP
  lookup yet (below).
- **Access**: `groups` on `config.map` and `config.layer`, and `tool_groups` on `config.map`
  (`{"print": ["plan"]}`); an empty list means everyone, as Hajk's `visibleForGroups`. Names are compared without
  regard to case. Set in the admin ("Synlig för", "Grupper för …"); users' groups on the admin's **Grupper**
  page (`PUT /api/admin/user-groups/<name>`, an empty list removes the user; names are stored lower-case).
- **A layer is as closed as its most open map**: its own groups must allow the user, and so must at least one map
  that shows it. A layer only in an internal map is internal.
- **Enforced on every endpoint**, not only in the map config: `/api/maps` and `/api/maps/<id>` (a closed map is 404,
  as a missing one), `/tiles`, `/api/info`, `/api/features` (a closed layer is 404) and `/api/search` (closed layers
  are not searched; a closed search tool is 403). Tiles of a closed layer are sent `Cache-Control: private`, so a
  proxy does not hand them to the next person; open layers stay `public`.
- **Admin**: this machine, as before (not through a proxy: `isLocal`), or a signed-in member of
  `HAJKIGO_ADMIN_GROUPS` through the proxy.

**Where hajkigo differs from Hajk, on purpose:**

- Restrictions hold with sign-in off: a closed map, layer or tool is hidden from everyone. Hajk shows everything.
- Sign-in on with no trusted address stops the server. Hajk trusts every address.
- A request with no user name sees what is open to everyone, so one install can serve a public and an internal
  map. Hajk refuses the map.

## Try it on this machine, without IIS

`tools/signin/dev_proxy.mjs` plays IIS: a page where you pick a user name (no password), and a proxy that sends
that name to its own hajkigo in the trusted header. **For testing only**: it listens on 127.0.0.1, and anyone who
reaches it can be anyone.

```powershell
cd C:\hajkigo
& "C:\Program Files\nodejs\node.exe" tools\signin\dev_proxy.mjs
```

Then open http://127.0.0.1:8081/_signin. The demo data (`npm run db:demo`) has:

| User | Groups | Sees |
|---|---|---|
| (none) | — | Demokommun without detail plans; no internal map |
| `anna` | plan | also detail plans and the map "Plankarta (intern)", without print |
| `per` | plan, gis-admin | the same, with print, and the admin (`HAJKIGO_ADMIN_GROUPS=gis-admin`) |

## Failure conditions

- **WMS, WMTS and WFS layers fetched by the browser** go straight to GeoServer, not through hajkigo. Hiding them
  from the map config hides them from the viewer, but anyone with the address can still ask GeoServer. A closed
  service layer needs GeoServer's own layer security as well (GeoServer documentation, "Security" → "Layer
  security"; not set up here).
- **A trusted address is trusted for any name.** With IIS on the same machine the trusted address is `127.0.0.1`,
  so anyone who can run a program on the server can claim any user. The same holds for Hajk. Keep the server's
  logins to administrators.
- **A proxy that passes on a header the browser sent** would let a browser name itself. The IIS rule in
  `docs/iis.md` overwrites the header on every request; check it (step 7 there).

## Not built yet

- Groups by LDAP lookup in Active Directory, as Hajk's `AD_URL` (needs a service account and an LDAP client; a
  decision, since the usual npm client, ldapjs, is no longer maintained — recalled, not checked).
- OIDC (Entra ID) sign-in beside the header.
