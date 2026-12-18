# Dynatrace Managed – Problems Analytics dashboard

A single, standalone HTML dashboard that shows problem analytics (volumes, open/closed trend, median time to resolve, most common problems, top root-cause and affected entities) for a **Dynatrace Managed** cluster. It is fed by the **Dynatrace Managed Environment API v2** (`GET /api/v2/problems`).

- The API token is never hardcoded, stored, or put in a URL. It lives in memory only (or in the proxy / builder process).
- Two ways to run it: **live** (through a small local proxy) or an **offline snapshot** (data embedded in a file).

> This is a community project, not a supported Dynatrace product.

![Example](./images/example.png)

## Requirements
- **Node.js 18 or newer** (current LTS recommended) for the proxy and the snapshot builder. There is nothing to `npm install`.
  - Install: <https://nodejs.org/en/download> (macOS with Homebrew: `brew install node`). Check with `node --version`.
- A modern browser (Chrome, Edge or Firefox).
- A host that can reach your Dynatrace Managed cluster over HTTPS.
- A **read-only API token** with the permissions listed below.

### API token permissions
Create the token in Dynatrace Managed (*Settings > Integration > Dynatrace API* / Access tokens):

| Scope | Needed for | Required? |
|---|---|---|
| **`problems.read`** (Read problems) | `GET /api/v2/problems`: all data shown in the dashboard | **Yes** |
| **`ReadConfig`** (Read configuration) | `GET /api/config/v1/managementZones`: the "Load zones from cluster" list and the zone dropdown | Optional. Without it you can still type zone names; zones found in the retrieved problems are added automatically. |

Grant nothing else. HTTP `401` = wrong, expired or revoked token; `403` = a scope is missing.

> Never paste a token into chat, tickets, URLs, scripts or `dt-config.json`. If a token was exposed, revoke it and create a new one.

### Cluster URL and environment ID
- `DT_TARGET`: the cluster root, e.g. `https://managed.example.com` (HTTPS only; HTTP is accepted for localhost only).
- Environment ID: the UUID in your environment URL, `https://managed.example.com/e/<environment-id>/`.
- If the cluster uses a private certificate authority, set `NODE_EXTRA_CA_CERTS=/path/to/ca-bundle.pem`. TLS verification is never disabled by these scripts.

## Files

| File | Purpose |
|---|---|
| `dynatrace-managed-problems-dashboard.html` | The dashboard (UI + data logic in one file). |
| `dt-proxy.js` | Optional read-only, same-origin proxy that serves the dashboard and forwards two API paths to the cluster, adding the token server-side. Needed for live mode. |
| `build-dashboard.js` | Calls the API from Node and writes `problems-dashboard-snapshot.html` with the data embedded. |

## Why a proxy? The CORS problem

A web page can only read responses from another origin if that server answers the browser's **CORS** checks. When the page sends an `Authorization` header, the browser first sends an `OPTIONS` preflight request. A Dynatrace Managed cluster does not answer it with `Access-Control-Allow-Origin` / `Access-Control-Allow-Headers` for your page's origin, so the browser **blocks the request before any HTTP response exists**. The dashboard then reports:

> *Request blocked / network unreachable (CORS, TLS or connectivity)*

Browsers deliberately do not tell scripts whether the cause was CORS, TLS or the network. The usual triggers are:
- The page was **opened from disk (`file://`)**: the browser sends `Origin: null`, which the cluster would have to explicitly allow (unsafe, normally not configured).
- The page is served from a **different host or port** than the cluster (cross-origin).
- **Mixed content**: an HTTPS page cannot call an HTTP API.
- **TLS** problems (untrusted, expired or mismatched certificate) or **network/VPN/DNS** problems.

Weakening browser security is not the fix. `dt-proxy.js` serves the dashboard **and** forwards the API calls from the same origin, so no cross-origin request exists. It also adds the `Api-Token` header on the server side, so **the token never reaches the browser**. The proxy is deliberately minimal: `GET` only, and only these paths are allowed, everything else returns 403/405:

- `/e/<env>/api/v2/problems`
- `/e/<env>/api/config/v1/managementZones`

If you do not want to run a proxy, use the **offline snapshot**: Node makes the API calls, so CORS does not apply.

## Execution

### Option A: live mode through the proxy

Run each command **separately**. If a long token wraps onto a second line the command breaks and the proxy exits with `Set DT_TARGET and DT_TOKEN`. This variant reads the token hidden, so it stays out of your shell history:

```bash
export DT_TARGET=https://managed.example.com
```

```bash
read -s "DT_TOKEN?Token: "; export DT_TOKEN      # zsh. In bash: read -s -p "Token: " DT_TOKEN; export DT_TOKEN
```

```bash
node dt-proxy.js
```

Open `http://localhost:8080/?env=<environment-id>` and in **Connection & diagnostics**:
1. Leave *API base URL* empty (the page is already same-origin with the proxy).
2. Tick **Send no Authorization header** (the proxy injects the token).
3. Optionally choose a management zone scope (see Filters).
4. Click **Save & load data**.

PowerShell:
```powershell
$env:DT_TARGET="https://managed.example.com"; $env:DT_TOKEN="<token>"; node dt-proxy.js
```

Proxy options: `PORT` (default `8080`) and `HOST` (default `127.0.0.1`, this machine only). `HOST=0.0.0.0` shares it on your network over **plain HTTP**: put TLS in front of it first. Keep the terminal open; closing it stops the proxy.

### Option B: offline snapshot (no proxy, no CORS)

```bash
DT_TARGET=https://managed.example.com DT_ENV_ID=<environment-id> node build-dashboard.js
```

You are prompted for the token (hidden) unless `DT_TOKEN` is set. The result, `problems-dashboard-snapshot.html`, opens in your browser. It makes **no network requests and contains no token, but it does contain your problem data**: treat it as confidential. To refresh it, run the script again.

Limit the snapshot to management zones:

```bash
# by name
DT_TARGET=https://managed.example.com DT_ENV_ID=<environment-id> DT_MZ="Production,Payments" node build-dashboard.js

# by id
DT_TARGET=https://managed.example.com DT_ENV_ID=<environment-id> DT_MZ_IDS="123,456" node build-dashboard.js

# list the cluster's zones and pick by number (needs ReadConfig), e.g. 1,3-4
DT_TARGET=https://managed.example.com DT_ENV_ID=<environment-id> DT_MZ_PICK=1 node build-dashboard.js
```

### Configuration
Environment variables for `build-dashboard.js`:

| Variable | Meaning | Default |
|---|---|---|
| `DT_TARGET` | Cluster URL | required |
| `DT_ENV_ID` | Environment ID (or put `/e/<id>` in `DT_TARGET`) | |
| `DT_TOKEN` | API token; prompted (hidden) if unset | |
| `DT_DAYS` | History to fetch. The dashboard timeframes can only look back this far | `365` |
| `DT_MAX` | Safety cap on problems; if reached, the snapshot is flagged INCOMPLETE | `200000` |
| `DT_MZ` / `DT_MZ_IDS` / `DT_MZ_PICK=1` | Management zone scope: names / ids / interactive pick | all zones |
| `DT_OUT` | Output file | `./problems-dashboard-snapshot.html` |
| `DT_NO_OPEN` | `1` = do not open the result in the browser | |

Optional `dt-config.json` next to the script (**never put the token in it**; it is ignored by git):
```json
{"target": "https://managed.example.com", "envId": "<environment-id>", "days": 365, "mz": ["Production"], "mzIds": ["123"]}
```
The builder exits with code `3` when the data is incomplete.

## How it works

- Calls `GET /api/v2/problems` with `from`, `to`, `pageSize=500`, `sort=-startTime` and, if a scope is set, a `problemSelector`.
- Follows `nextPageKey` (follow-up pages send only `nextPageKey`, as the API requires), de-duplicates by `problemId`, and retries 429/5xx/network errors with back-off (honouring `Retry-After`).
- **Incomplete retrieval is never hidden.** If paging fails midway or the maximum number of problems is reached, an **INCOMPLETE** banner and badge appear.
- Management zones come from `GET /api/config/v1/managementZones`; if that is not permitted, zones seen in the problems plus an optional manual list are used.

### Metric definitions
- **Reporting definition** is an explicit choice: *started in timeframe* (default), *closed in timeframe*, or *Dynatrace native*. In snapshot mode "native" is emulated as start **or** end inside the window.
- **Open / closed** in the trend is each problem's *current* status, bucketed by start time. The "resolved" line is bucketed by end time.
- **Median MTTR** = median(end - start) over **closed** problems with valid timestamps. Per-bucket medians use the raw durations in that bucket, never a median of medians.
- **Root cause** is aggregated by entity ID; a missing root cause is shown as "Unknown / Not identified" (optional in the ranking). **Affected** = distinct problems per entity ID.
- Management zones are not a partition: a problem can belong to several zones.

### What the page shows
KPI tiles (Total, Open, Closed, Median MTTR), *Problems trend*, *Problems vs. Median MTTR*, *Top 10 root cause entities*, *Top 10 affected entities*, *Most common problems* (by title, or by title + impacted entity), a definitions note, and a **Connection & diagnostics** drawer (status, last HTTP status, pagination, zone source, last error, request log without credentials).

## Filters

All filters apply to the **whole report** (KPIs, charts, rankings and tables).

| Filter | Where | Behaviour |
|---|---|---|
| **Timeframe** | Filter bar | 24 h, 7 d, 30 d (default), 90 d, 6 mo, 12 mo or a custom range. Re-queries the cluster in live mode. |
| **Reporting definition** | Filter bar | Started in timeframe / Closed in timeframe / Dynatrace native. |
| **Management zone scope** (optional) | Connection drawer | Limits what is **pulled from the cluster**, so every figure is restricted to the chosen zones. Type zone names (comma-separated, exact and case-sensitive) and/or click **Load zones from cluster...** and tick one or several zones. Empty = all zones. A banner shows the active scope. |
| **Management zone** | Filter bar | Narrows to one zone *within* the scope (live: re-queries; snapshot: client-side). |
| **Problem category** | Filter bar | Multi-select on `severityLevel`, applied client-side. |
| **Exclude short-lived problems** | Filter bar, **on by default** | Removes **closed** problems lasting: Availability <= 3 min; Slowdown (Performance), Error, Resource Contention <= 5 min (inclusive). Open problems and other severities are never removed; the note at the bottom shows how many were removed. |
| **Only problems started in business hours** | Filter bar, off by default | Keeps problems that **started** Monday to Friday between a start time (inclusive) and an end time (exclusive), in the browser's time zone. If end <= start the window wraps past midnight (e.g. 22:00-06:00). Public holidays are not handled. |
| **Show "Unknown / Not identified"** | Filter bar | Includes problems without a root cause in the root-cause ranking. |
| **Chart resolution** | *Auto / Hours / Days* on the two trend charts | Auto picks hour (<= 2 d), day (<= 35 d), week (<= 120 d), otherwise month. Hours is limited to timeframes <= 31 days. |
| **Group by** | "Most common problems" card | By problem title (with the top 3 impacted entities) or by title + impacted entity. |
| **Clear filters** | Filter bar | Resets the filters (the management zone scope in the drawer is kept). |
| **Export PDF** | Header | Prints the current view as one page sized to your window; choose **Save as PDF** in the print dialog. |

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `ERR_CONNECTION_REFUSED` on `localhost:8080` | The proxy is not running. It exits at start-up when `DT_TARGET` / `DT_TOKEN` are missing (often a wrapped command line), or you are using another `PORT`. Start it again and keep that terminal open. |
| *Request blocked / network unreachable (CORS, TLS or connectivity)* | The page is not served through the proxy (opened from disk, or a direct cluster URL was entered). Use Option A with an empty base URL, or Option B. |
| `401` authentication error | Token wrong, expired or revoked. |
| `403` insufficient permissions | The token lacks `problems.read` (data) or `ReadConfig` (zone list only: type zone names instead). |
| `502` from the proxy | The proxy could not reach the cluster: check `DT_TARGET`, VPN/network and TLS/CA (`NODE_EXTRA_CA_CERTS`). |
| INCOMPLETE banner | A page failed or the maximum number of problems was reached. Do not use the figures as totals; retry or raise the limit in the drawer's *Limits*. |
| A zone typed by name returns nothing | Names are exact and case-sensitive. Prefer **Load zones from cluster...**. |

## Limitations
- The Problems API maximum timeframe on your Managed version may be shorter than the default 365-day fetch.
- Whether your Managed version offers a CORS allowed-origins setting is not assumed; the proxy is the supported path for live mode.
- Exact API semantics of `from` / `to` for problems active across the window can differ between versions; use the *Reporting definition* selector to make the counting rule explicit.

