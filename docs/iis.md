# IIS in front of hajkigo

A municipality's web server is usually IIS. IIS takes the public address, the certificate (HTTPS), and later the
sign-in (`docs/sign-in.md`). It passes each request on to hajkigo on `http://127.0.0.1:8080`. hajkigo keeps
`HAJKIGO_HOST=127.0.0.1` (the default), so nothing on the network reaches it except through IIS.

Not tried on a real IIS here: this follows Microsoft's walkthrough (Ruslan Yakushev, "Reverse Proxy with URL
Rewrite v2 and Application Request Routing", Microsoft Learn, updated 2022-04-27,
https://learn.microsoft.com/iis/extensions/url-rewrite-module/reverse-proxy-with-url-rewrite-v2-and-application-request-routing).
Steps marked *(unchecked)* are my understanding, not read in that page.

## Before: turn on IIS (Windows 11 or Windows Server)

Done by the server's administrator, in an **elevated** PowerShell (Run as administrator). *(unchecked: feature names
from my knowledge of Windows; list them with `Get-WindowsOptionalFeature -Online | Where-Object FeatureName -like
'IIS-*'` if one is refused.)* On Windows Server, `Install-WindowsFeature Web-Server, Web-Windows-Auth -IncludeManagementTools` instead.

```powershell
Enable-WindowsOptionalFeature -Online -All -FeatureName IIS-WebServerRole, IIS-WebServer, IIS-ManagementConsole, IIS-WindowsAuthentication
```

Then http://localhost/ shows the IIS start page. Port 80 must be free first (`netstat -ano | findstr ":80 "`).
The two modules in step 1 are installers from Microsoft's pages, run after IIS is on:
URL Rewrite 2.1, https://www.iis.net/downloads/microsoft/url-rewrite, and
ARR 3.0, https://www.iis.net/downloads/microsoft/application-request-routing.
Use the **Default Web Site** as hajkigo's site (step 4) when the machine serves nothing else.

Or from the same elevated PowerShell. These are the 64-bit English installers on Microsoft's download host; the
links answered 200 on 2026-11-16 (URL Rewrite 6 078 464 bytes, ARR 2 498 560 bytes). ARR needs URL Rewrite first.

```powershell
$dl = "$env:TEMP\iis-modules"; New-Item -ItemType Directory -Force $dl | Out-Null
Invoke-WebRequest https://download.microsoft.com/download/1/2/8/128E2E22-C1B9-44A4-BE2A-5859ED1D4592/rewrite_amd64_en-US.msi -OutFile "$dl\rewrite_amd64_en-US.msi"
Invoke-WebRequest https://download.microsoft.com/download/E/9/8/E9849D6A-020E-47E4-9FD0-A023E99B54EB/requestRouter_amd64.msi -OutFile "$dl\requestRouter_amd64.msi"
Get-AuthenticodeSignature "$dl\*.msi" | Format-Table Status, @{n="Signer"; e={$_.SignerCertificate.Subject}}
Start-Process msiexec.exe -Wait -ArgumentList "/i `"$dl\rewrite_amd64_en-US.msi`" /qb /norestart"
Start-Process msiexec.exe -Wait -ArgumentList "/i `"$dl\requestRouter_amd64.msi`" /qb /norestart"
Test-Path "$env:windir\System32\inetsrv\rewrite.dll", "$env:ProgramFiles\IIS\Application Request Routing\requestRouter.dll"
```

The signature check must say **Valid**, signed by Microsoft Corporation, before the two installs. The last line
must print `True` twice.

## Steps

1. Install the IIS modules **URL Rewrite** and **Application Request Routing (ARR)**, both free from Microsoft.
2. IIS Manager → the server node → **Application Request Routing** → **Server Proxy Settings** → tick
   **Enable proxy**. Proxying is off by default. Or, elevated, `& "$env:windir\System32\inetsrv\appcmd.exe" set
   config -section:system.webServer/proxy /enabled:"True" /xForwardedForHeaderName:"X-Forwarded-For" /commit:apphost`
   (also step 3) *(unchecked: the attribute name; appcmd refuses an unknown one)*.
3. On the same page, **Preserve client IP in the following header** must be ticked, with `X-Forwarded-For`
   *(unchecked: I believe this is the default)*. hajkigo's admin refuses any request carrying that header
   (`isLocal`, `app/server/main.mjs`). Without it, every browser on the network would look like the server itself
   and could open `/admin`. Step 6 checks this.
4. Give hajkigo **its own site** (or its own host name, `karta.kommun.se`), not a folder under another site.
   The pages ask for `/api/...` and their scripts and styles from the root, so `kommun.se/karta/` would not work.
5. In that site's `web.config` (`tools/iis/web.config` is the whole file; for the Default Web Site, elevated:
   `Copy-Item C:\hajkigo\tools\iis\web.config C:\inetpub\wwwroot\web.config`), under `<system.webServer>`:

   ```xml
   <rewrite>
     <rules>
       <rule name="geoserver" stopProcessing="true">
         <match url="^geoserver(/(gwc/service/(wms|wmts)|wms|wfs|ows))$" />
         <action type="Rewrite" url="http://127.0.0.1:8090/geoserver{R:1}" />
       </rule>
       <rule name="hajkigo" stopProcessing="true">
         <match url="(.*)" />
         <action type="Rewrite" url="http://127.0.0.1:8080/{R:1}" />
       </rule>
     </rules>
   </rewrite>
   ```

   The first rule passes GeoServer's map services (the paths the maps call; its admin pages and REST API stay
   internal) on to GeoServer, the second every other path to hajkigo. No outbound rule
   is needed, because hajkigo's links are already relative to the root. For the GeoServer rule, hajkigo's `.env`
   needs `HAJKIGO_PUBLIC_URLS=http://127.0.0.1:8090/geoserver=/geoserver`: layers stored with GeoServer's internal
   address are then given to the browser as `/geoserver/…`, while hajkigo's own requests (search) keep the internal
   one. A layer's search WFS (`search_url`) is handed to the browser too, mapped the same way: every service
   address in a map is visible to its visitors. With that setting, a map opened straight on http://127.0.0.1:8080/ has no GeoServer layers; open it through
   IIS (http://127.0.0.1/) or `tools/signin/dev_proxy.mjs`, which serves the same paths.
6. Check from **another computer**:
   - `https://<site>/` shows the map;
   - `https://<site>/admin` answers **403** ("only from this machine").

   If the admin opens, step 3 is not in effect. Stop the site until it is.

## Sign-in (optional)

IIS signs the user in with Windows authentication and hands hajkigo the account name in a header, as Hajk
expects (`docs/sign-in.md`). *(unchecked: written from my knowledge of IIS, not tried here.)*

7. In IIS Manager, on hajkigo's site: **Authentication** → **Windows Authentication** on. Leave **Anonymous** on
   too if the public map should open without signing in; the name is then empty for those visitors.
8. **URL Rewrite** → **View Server Variables** → **Add** `HTTP_X_CONTROL_HEADER`. IIS refuses to set a variable
   that is not on this list.
9. In the rule from step 5, after `<match ... />`:

   ```xml
   <serverVariables>
     <set name="HTTP_X_CONTROL_HEADER" value="{LOGON_USER}" />
   </serverVariables>
   ```

   The rule sets the header on every request, so one a browser sent itself is overwritten.
10. In hajkigo's `.env`: `HAJKIGO_AUTH=header`, `HAJKIGO_AUTH_TRUSTED_IPS=127.0.0.1`, and
    `HAJKIGO_ADMIN_GROUPS=<group>` if the admin should open through IIS. Groups go in `config.user_group`.
11. Check from another computer: signed in, `https://<site>/api/maps` answers with `"user": "<your name>"`. Then
    send a header yourself, e.g. `curl.exe -H "X-Control-Header: someone" https://<site>/api/maps` without signing
    in: the answer must not name "someone". If it does, step 9 is not in effect; stop the site until it is.

## Reach it only from your own Tailscale devices

For a test machine on a private tailnet: IIS should answer only your own devices, and only through Tailscale.
The rule below is narrowed twice:

- **`-InterfaceAlias Tailscale`**: only connections arriving on the Tailscale adapter (`ipconfig` lists it as
  "Unknown adapter Tailscale"), so nothing on the home or office network gets in.
- **`-RemoteAddress`**: only the addresses of devices signed in with *your* Tailscale account, read from
  `tailscale status --json` (`Self.UserID`, each peer's `UserID` and `TailscaleIPs`). Devices shared into the
  tailnet by another account are left out.

Tailscale already encrypts the traffic, so plain HTTP on port 80 is enough there. In an elevated PowerShell:

```powershell
# IIS opens port 80 to everyone with its own rule; turn that off. (unchecked: the group name IIS uses)
Disable-NetFirewallRule -DisplayGroup "World Wide Web Services (HTTP)"
# Your own devices' Tailscale addresses (IPv4 and IPv6), not this machine's.
$ts = & "$env:ProgramFiles\Tailscale\tailscale.exe" status --json | ConvertFrom-Json
$mine = $ts.Peer.PSObject.Properties.Value | Where-Object UserID -eq $ts.Self.UserID | ForEach-Object { $_.TailscaleIPs }
$mine
New-NetFirewallRule -DisplayName "hajkigo: IIS from my Tailscale devices" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 80 -InterfaceAlias Tailscale -RemoteAddress $mine -Profile Any
# Any other enabled rule that allows port 80 widens it again; this must list only the rule above.
Get-NetFirewallRule -Direction Inbound -Action Allow -Enabled True | Where-Object { ($_ | Get-NetFirewallPortFilter).LocalPort -contains "80" } | Select-Object DisplayName
```

Windows Firewall lets a connection in when any enabled rule allows it, so the last command is the check that
matters. The list is fixed when the rule is made: a new device, or one removed and added again (it gets a new
address), needs the rule removed (`Remove-NetFirewallRule -DisplayName "hajkigo: IIS from my Tailscale devices"`)
and the last two commands run again.

Then from a phone: Tailscale on, `http://<this machine's address from tailscale ip -4>/` opens the map; Tailscale
off (mobile data), it does not. hajkigo (8080) and GeoServer (8090) listen on 127.0.0.1 only and cannot be reached
from the network at all; IIS is the only way in.

## COG files

A COG layer is read by the browser straight from the file's address with HTTP range requests; neither hajkigo
nor GeoServer is in between, and hajkigo's own server answers no byte ranges. So IIS serves the files itself:

1. Put the `.tif` files in a folder under the site (for example `C:\hajkigo-data\cog`) and add it as a virtual
   directory `/cog`. IIS's static file handler answers range requests (206) on its own; no proxy rule is needed.
2. Give the layer the address the browser will use, on the same site as the map (`https://kommun.se/cog/x.tif`):
   same site means the browser needs no CORS headers and sends its sign-in with each request.
3. Restricted files: put `/cog` behind the same sign-in as the map ("Sign-in (optional)" above). hajkigo's access
   groups hide a layer's configuration only, not the file's address: IIS is what refuses a visitor outside
   the group. Open data needs none of this, and can sit on any static host (`docs/static-site.md`).

## What is not covered yet

- COG files from IIS (above): not yet tried on the test machine — range answers, the `.tif` MIME type
  (`image/tiff`) and the sign-in on range requests are each to be checked once.

- GeoServer's admin pages through IIS: left out on purpose; use them on this machine (http://127.0.0.1:8090/geoserver/web/).
  A new service path a map needs goes into the geoserver rule; `tools/signin/dev_proxy.mjs` reads the same rule.
