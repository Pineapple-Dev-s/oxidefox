# Deploying OxideFox in an organisation

OxideFox is a portable folder: no installer, no administrator rights, no
service. This page covers what an administrator can control.

## Deploying

- Copy the extracted release folder anywhere users can read it (for
  example `C:\Program Files\OxideFox` or a network share mirrored locally),
  and create shortcuts to `OxideFox.exe`. Each user's data lives in
  `%LOCALAPPDATA%\OxideFox` (profile, `config.json`, backups, logs).
- `oxidefox-cli shortcuts` creates the Start-menu entry for the current
  user; `oxidefox-cli default-browser` registers OxideFox as a browser for
  the current user (Windows then asks the user to confirm, by design).
- The engine folder must be writable at start-up only if you want OxideFox
  to manage its own policies (see below). In a read-only location, ship the
  final `gecko/distribution/policies.json` yourself.

## Policies

OxideFox writes `gecko/distribution/policies.json` at each start from its
own defaults (telemetry off, studies off, uBlock Origin, search engines…)
and the user's settings. To add or override policies, put an
**`admin-policies.json`** file next to `OxideFox.exe`, in Firefox's
[policy format](https://mozilla.github.io/policy-templates/). It is merged
over the generated document at every start: objects are merged key by key,
other values replace OxideFox's. The launch log (`oxidefox-cli logs`)
reports `admin policies: …` or the reason the file was ignored.

```json
{
  "policies": {
    "Homepage": { "URL": "https://intranet.example/", "Locked": true, "StartPage": "homepage" },
    "WebsiteFilter": { "Block": ["https://*.casino.example/*"], "Exceptions": [] },
    "DisableDeveloperTools": true,
    "Proxy": { "Mode": "manual", "HTTPProxy": "proxy.example:3128", "UseHTTPProxyForAllProtocols": true, "Locked": true },
    "Certificates": { "ImportEnterpriseRoots": true },
    "Preferences": {
      "browser.download.dir": { "Value": "H:\\Downloads", "Status": "locked" }
    },
    "ExtensionSettings": {
      "*": { "installation_mode": "blocked" },
      "uBlock0@raymondhill.net": { "installation_mode": "force_installed",
        "install_url": "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi" }
    }
  }
}
```

- **Locking settings:** use the policy that matches (Homepage, Proxy,
  DNSOverHTTPS, SearchEngines…) with `"Locked": true`, or `Preferences`
  with `"Status": "locked"` for any Gecko preference. Locked preferences
  win over the user's OxideFox settings.
- **Windows certificate store:** `Certificates.ImportEnterpriseRoots`
  makes the engine trust the roots installed in Windows.
- **Group Policy / registry (OxideFox settings):** the Windows archive
  carries `policies\OxideFox.admx` and `policies\en-US\OxideFox.adml`
  (or write them with `oxidefox-cli policies admx <folder>`). Copy them to
  `C:\Windows\PolicyDefinitions` (or the domain's central store): every
  OxideFox setting of `config.json` then appears under *Administrative
  Templates > OxideFox*, for the computer or the user. A set policy is
  written under `Software\Policies\OxideFox` (HKLM wins over HKCU); the
  launcher applies it over the user's `config.json` and locks it, so the
  settings page and agents cannot change it. On/off settings are
  `REG_DWORD` 1/0, the others `REG_SZ`. `oxidefox-cli policies` lists what
  is imposed on a machine. On Linux and macOS (paused, see
  [PLATFORMS.md](PLATFORMS.md)) the same settings went in
  `/etc/oxidefox/policies.json` (an object, as in `config.json`).
- **Group Policy (Gecko):** Mozilla's own ADMX templates target the
  Firefox registry keys; whether the unbranded engine reads them has not
  been verified for OxideFox, so for Gecko policies prefer
  `admin-policies.json`.
- **Updates:** the start page checks GitHub releases at most every 12
  hours; a release is downloaded only when the user clicks it, verified
  (SHA-256) and installed at the next start. To manage versions yourself,
  set the `check_updates` policy to disabled (or `"check_updates": false`
  in each user's `config.json`) and deploy new folders. `update_channel: "stable"` skips pre-releases.
- **What the HUD receives:** the launcher hands the HUD extension part of
  the configuration through Gecko's managed storage (the `3rdparty`
  section of `policies.json`, read with `storage.managed`), so a policy on
  the matching setting reaches it too. Among others: `historyDays`
  (`history_days`: history older than this is erased, 0 keeps all),
  `uaCompat` (`ua_compat`: hosts that get Chrome's user-agent),
  `maxDownloads` (`max_downloads`: downloads running at once, 0 no limit),
  `sleepExceptions`, `federatedEngines` and `updateChannel`. Do not write
  these keys yourself: set the OxideFox setting, the launcher keeps them in
  step at every start.

## Network

The browser uses the system proxy settings by default (Gecko's own
default). The OxideFox daemon only listens on `127.0.0.1`
and never connects to the network. OxideFox's own requests are the update
check to `api.github.com` and, when `adblock` is on, the uBlock Origin
download from `addons.mozilla.org` (through the `ExtensionSettings`
policy); everything else is the pages users visit and Gecko's own
services (safe-browsing lists, certificate revocation).

## Support data

`oxidefox-cli doctor` checks a machine; `oxidefox-cli logs` shows the end of
the launch log; the Settings page has "Copy diagnostic", which lists
versions and the names (not values) of changed settings.
