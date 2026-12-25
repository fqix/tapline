# Changelog

All notable changes to Tapline are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Security test submodule expansion** — auth modules (JWT, OAuth 2.0/OIDC, SAML, WS-Federation, CAS, SSO chain, cross-cutting, WAF, 401/403, Cookie) now generate per-submodule request variants with mutate-in-place payloads instead of hardcoded tokens. Added `auth::cookie` module with 19 submodules. Added shared token helpers in `src/shared/security/auth/tokens.ts`.

## [0.17.0]

### Added

- **Hidden noisy headers** — the eye button in the request table hides typical browser
  headers (User-Agent, `Sec-Fetch-*`, `Sec-Ch-Ua-*`, …) in request/response and fuzzer views
  only; capture, sending, storage and rules are untouched. The comma-separated list is
  configurable under Settings → General; `Prefix-*` matches by prefix, otherwise exact,
  case-insensitively, and an empty list hides nothing. Filtered views show how many headers
  are hidden with a button to turn the filter off.
- **Interceptors** — programmable request/response interceptors running after the rules
  and breakpoints: modify method, URL, headers and body, short-circuit with a synthetic
  response, replace a whole response, or fail the exchange with a readable 502 (or a
  dropped connection). Request interceptors run in registration order, response
  interceptors in reverse (onion model); scopes reuse rule URL/method/match syntax, and
  hosts in `tapline.ssl.noHosts` bypass them. Register interceptors over MCP
  (`list_interceptors`, `add_request_interceptor`, `add_response_interceptor`,
  `remove_request_interceptor`, `remove_response_interceptor`,
  `set_interceptors_active`, gated by Allow MCP rule changes) or in process via
  `engine.addRequestInterceptor` / `addResponseInterceptor`.
- **Intercept mode** — the pause/play button in the toolbar and Tapline view title bar
  holds every request and non-streaming response at a breakpoint until continued or
  aborted, so the browser's navigation stops at the request and again at the response for
  editing.
- **Filter Scope** — the toolbar Target control is now a Scope multiselect (All / Targets /
  OOB). Targets keeps requests matching the configured targets; OOB keeps requests talking
  to the out-of-band endpoint. All clears the scope; selected scopes combine with OR.
- **Filter toolbar** — besides Scope, the request table filters by status class (1xx–5xx),
  State (success / pending / error), highlight Color, Params (with or without parameters)
  and Vuln category.
- **WAF detection and bypass** — captured requests are fingerprinted for WAF vendors
  (Cloudflare, AWS, Akamai, Azure, Sucuri, F5, Imperva) and flagged with a `security::waf`
  module. _Test bypass WAF_ in the request context menu sends bypass probes (padding,
  `X-Forwarded-For` spoofing, `X-Original-URL` / `X-Rewrite-URL` override, content-type
  switching, chunked and CL/TE variants, encoded paths, HTTPS-to-HTTP downgrade), each as
  its own captured row. Settings → WAF picks which probes run.
- **Fuzzer attack modes** — Sniper, Battering ram, Pitchfork and Cluster bomb decide how
  one or more payload sets are spread over the fuzz markers.
- **Projects** — the Projects group in the Tapline sidebar creates, loads, renames and
  deletes projects. A project keeps its targets, sessions and captured requests in the
  extension's global storage.
- **Request pacing** — Settings → Fuzzing paces the requests the fuzzer and the 401/403 and
  WAF bypass tests generate: delay, jitter, maximum concurrent requests, requests per
  second, stop after N consecutive failures (5xx, timeout, refused connection), path
  wordlist depth and per-request timeout.

### Changed

- **Settings → WAF, 401/403 bypass, Fuzzing** — removed the redundant duplicate controls.
  WAF and bypass now show only their module checkbox grids (the old "enabled sub-tests"
  textarea/Save blocks are gone); Fuzzing shows the detailed setting list with
  descriptions and Save instead of the separate top-level row list. All preference keys,
  defaults and backend validation are unchanged.
- **Toolbar** — _Open Captured Browser_ is now _Open Browser_. It sits left of
  _Start capture_ in the Tapline view title and was removed from the view title's
  more-actions menu. _Open Browser_ is yellow, _Start Capture_ green,
  _Start Intercepting_ blue and _Clear traffic_ red.
- Upgrade bundled sing-box core from 1.14.4 to 1.14.10 and align the inspection engine's
  QUIC dependency with upstream. Upstream fixed the SOCKS5 UDP reply race, allowing patch
  0002 to be dropped.

## [0.16.0]

### Changed

- The request context menu no longer lists _Common Auth Tests_ between _Send to Fuzzer_ and
  _Send to Security_; it remains under _Send to Security_, renamed to _Test Commons_.

### Added

- **Settings → Out-of-band (OOB)**: enable or disable the interactsh endpoint, start it
  with VS Code, start/stop it on demand and copy its hostname. In fuzz wordlists,
  `{{OUT-OF-BAND}}` is replaced with that hostname. The OOB pane under the Composer now
  only shows the endpoint and its callbacks.
- **Send to Sessions** in the request table context menu adds a captured request to the
  **Sessions** entry in the sidebar tree as `Sessions → host → #n`, numbered per host in send
  order. Clicking a `#n` leaf selects the original request in the table and shows it in the
  inspector. Sessions are no longer derived automatically when a row is clicked; stored
  sessions still merge their auth headers, cookies and token query parameters into matching
  captured and replayed requests, and can be replayed from their inline action. The old
  Sessions tab and its add/edit form are gone; Matrix and OOB moved under the Composer.
- **Send to Authorizer** in the request context menu (sidebar tree and traffic table):
  pick at least one session belonging to the request's subdomain (Anonymous always runs
  implicitly, its auth stripped) and compare the responses side by side — Anonymous as
  column 1, then each session's status, length and time. A session returning the same
  status and length as Anonymous, or the same response as another session, is flagged.
- **Auth Matrix** on a clicked request (comparison icon in the inspector header, or
  **Create Auth Matrix** in the request's context menu): pick at least two sessions in
  scope of the request's host via checkboxes and run the matrix; the same request is
  resent with each session's auth method only (existing auth is replaced), the clones are
  sent in parallel, and the results table shows, per selected session, the status code,
  response size, response time and whether the response body matches the original. Hosts under **Sessions**
  that are subdomains of a configured target now get the same target highlight as in Hosts.
  Sessions are deduplicated by id and by auth fingerprint (on save, on read and in the tree),
  sending a request to Sessions twice no longer duplicates its entry, and only auth headers,
  auth cookies and auth query parameters (tokens, JWT, API keys, ...) are ever applied from a
  session — the unauthenticated matrix row sends no auth at all.
- Sessions in the sidebar tree can be cleared from the context menu: **Clear all sessions** on
  the Sessions heading, **Clear sessions in this host** on a host under Sessions and **Clear this
  session** on a `#n` entry or session only remove session data (definitions and entries sent to
  Sessions); captured requests under Hosts are independent and kept. Clearing under Hosts still
  deletes captured traffic.
- **Settings → Security tests** tab (below _Filters_): the auth security test catalog grouped
  by module (1–7) with a master checkbox per module and one checkbox per submodule
  (1.1, 1.5, 7.1, …). Every test starts enabled; uncheck to disable it, and disabled tests are
  left out of the applicable-test catalog.
- The Security tests tab now filters by the selected request: `detectAuthMechanisms` inspects
  its headers, URL and body (JWT, SAML, OAuth2/OIDC, WS-Federation, CAS markers) and only
  the tests of the detected modules are listed, with `auth::common` always shown. When no
  specific mechanism is detected, the tab notes "No specific auth mechanism detected.
  Showing common tests.".
- Complete auth security test catalog (`authTests.ts`): all 107 probes across the JWT,
  OAuth2/OIDC, SAML, WS-Federation, CAS, SSO-chain and cross-cutting modules now have a
  concrete draft mutation (or, for replay/observation probes, an unchanged resend) and a
  per-test applicability check, and are listed under _Auth Security Tests_ in the README.
- Highlight captured requests from the context menu (six colours, plus clear) and filter
  them with `color:red` (or `-color:none` for unhighlighted requests) in the filter box.
- Send a manual selection to the MCP endpoint as one ordered context group. The new
  `get_context` tool lists the groups and returns a group's requests in capture order with
  their notes, highlights, headers, bodies and cURL, so an assistant can reason about the
  flow as a whole.
- **Tapline Settings → MCP** shows the endpoint the agent currently serves and opens the
  same _Configure MCP Server…_ dialog as the command, instead of leaving the install and
  copy actions only in the palette.

### Security

- The shared agent's Unix socket is now owner-only (`0600`); previously any local user
  process that could reach it could register as a window session and drive capture.
- Fuzz wordlists can only be read after being picked in the file dialog (or built-ins);
  a wordlist path sent by the panel is never opened from disk directly.
- Automatic traffic analysis redacts auth header values, cookies and auth query
  parameters before anything is sent to the configured LLM endpoint; names are kept.
- Retained WebSocket frames are now capped by total bytes as well as count, so one long
  connection cannot hold hundreds of times the body-retention limit in memory.

- Build the core with Go 1.27.5 and `golang.org/x/net` 0.64.0 (plus matching
  `x/crypto`, `x/sys`, `x/term` and `x/text`), fixing the reachable standard library and
  HTTP/2 advisories govulncheck reports.

## [0.15.0]

### Added

- Rules can match on more than the URL and method: `match` takes request `headers`,
  `query` parameters (exact, `*` as a wildcard, empty for "present") and `body` text. The
  rules editor has them under _More conditions_, and the MCP rule tools accept them.
- `fault` rules imitate a broken network: `timeout` never answers until the client gives
  up, and `close` drops the connection without an answer.
- MCP rule and breakpoint tools: `list_rules`, `create_rule`, `update_rule` and
  `delete_rules` manage breakpoints, rewrites, map-local, map-remote, block and throttle
  rules, and `resume_request` / `abort_request` continue (optionally edited) or fail a
  request held at a breakpoint. Rules created by an assistant apply at once and appear in
  the rules editor; they need a `url` and map-local ones take an inline body only.
  Changing rules is off until **Allow MCP rule changes** (`tapline.mcp.allowRuleChanges`)
  is turned on. `list_requests` accepts `status: "paused"`, `status` reports paused
  requests, and `send` / `replay` return a request as soon as a breakpoint holds it.
- Fuzzer auto-calibration: random baseline requests mark replies with the same status and
  size as noise, so real anomalies stand out.
- Target signal for chosen domains, subdomains and file extensions in the toolbar: matching
  rows are marked and other requests stay visible.
- Noise filters in Settings, grouped by type (CDNs, analytics, fonts, media, widgets,
  auth/payment and static extensions) and enabled by default, hide those rows from the table.
- Bypass 401/403 context action: sends gobypass403-style path, encoding, case, method and
  trusted-header variants and reports them in the Fuzz tab.
- Fixed `Set Fuzz` on query/form fields: the marker is percent-encoded by the editor and is
  now recognized (and filled) in its encoded form.
- Wordlists in the fuzzer are shown in two columns: pick one on the left to view or edit its
  payloads on the right. Edits apply to the current run only and are not saved to the file.
- Expanded the built-in fuzzer wordlists with GraphQL, JWT, deserialization, cache, LLM,
  business-logic, mass-assignment and authentication payloads, and broadened suspicious-
  parameter detection to JSON, multipart and bracket-style names (NoSQLi, SSTI, file upload,
  auth, XXE, GraphQL, JWT, access control and prototype pollution) plus multilingual OWASP
  names in Spanish, French, German, Chinese, Russian and Japanese.

### Fixed

- A replayed request held at a breakpoint is no longer ended by the replay timeout while
  it waits to be continued.
- Settings carried over from the old `tapline.*` user settings on first start could be
  lost again right away and fall back to their defaults. They are now stored as a single
  write instead of one at a time, and checked afterwards.
- When the MCP port is held by another capture agent, typically an older build kept alive
  by a window that has not reloaded yet, the agent now takes the port once it is free
  instead of staying without an MCP endpoint.

## [0.14.0]

### Added

- Fuzzing in Fuzz: mark `$FUZZ$` positions in the URL, headers or body, load local
  wordlists and send one request per payload with live progress and a stop control.
  _Send to Fuzzer_ is available from the traffic views, context menus and inspector.
- Highlight suspicious parameter names (SSRF, SQLi, XSS, LFI, open redirect, RCE) in the
  traffic table and inspector, with a `param:<kind>` filter term.
- _Open Captured Browser_ launches Chrome, Firefox, Edge, Brave or Chromium with an
  isolated, proxy-configured profile that trusts the Tapline CA.

### Changed

- The composer is now Fuzz, and selecting a row in the traffic table prefills it.
- Upgrade bundled sing-box core from 1.14.3 to 1.14.4 and align the inspection
  engine's QUIC dependency with upstream.

### Security

- Build the core with Go 1.27.4, `github.com/andybalholm/brotli` 1.2.7 and
  `github.com/klauspost/compress` 1.20.2, fixing reachable standard library and
  decompression advisories reported by govulncheck.

## [0.13.2]

### Changed

- Upgrade bundled sing-box core from 1.14.2 to 1.14.3. Upstream moved component
  lifecycles to scoped cleanup and removed runtime inbound reloading, so the inspector
  now starts and closes per-window inlets itself.

### Security

- Build the core with Go 1.27.2 and `golang.org/x/net` 0.60.0, fixing reachable
  standard library and HTTP/2 advisories reported by govulncheck.

## [0.13.1]

### Fixed

- A tunnel for a host that is not decrypted could be recorded as failed with "use of
  closed network connection" when the client closed right after reading its response,
  most often on Windows. It now completes normally.

### Changed

- The interception engine is a separate Go module in `engine/`, tested on its own. The
  sing-box patch series now holds only the glue and the reduced protocol registry (about
  1,300 lines instead of 6,400), and the unused `sing-box api` subcommands are no longer
  compiled into the core.
- Open VSX releases use trusted publishing over OIDC instead of an access token.

## [0.13.0]

### Changed

- Upgrade bundled sing-box core from 1.14.0 to 1.14.2. Upstream merged lifecycle
  synchronization for the network manager, allowing former patch 0002 to be dropped.

## [0.12.4]

### Security

- `-d @file` in an imported curl command is read only from inside the open workspace
  folders. A pasted command could previously name any absolute path, or escape a folder
  with `..` or a symlink, and stage that file's contents in the composer body.
- Decoding a compressed body is capped at 64 MiB. A few hundred kilobytes of crafted
  gzip, brotli or zstd expanded unbounded and synchronously in the agent shared by every
  window; oversized bodies are now left encoded instead.
- CI installs strictly from the committed lockfile. Regenerating it before `npm ci`
  re-resolved semver ranges on every run, so a newly published version could have
  reached the VSIX that the release workflow publishes.
- The release workflow pins `azure/login` to a commit and the `vsce`/`ovsx` publishers
  to exact versions, so a moved tag or a fresh publish cannot run in the job holding the
  Marketplace identity.
- Strings embedded in the panel's inline script escape `<`, so a translation containing
  `</script>` cannot end the block early.

### Fixed

- Linux reported the root certificate as trusted as soon as the anchor file matched,
  even when the distribution's CA bundle had not been regenerated and clients still
  rejected it; that state now reports as installed.

### Changed

- The four fixes that had accumulated on top of the sing-box core patch are folded back
  into it, restoring the documented layout: Tapline's own core sources in one patch, and
  a separate patch per upstream networking fix. The resulting tree is unchanged.
- `npm run format:check` covers the whole repository instead of a hand-listed subset, so
  an unformatted config can no longer pass CI. Vendored sing-box sources and build output
  are excluded, and YAML keeps its two-space indent.
- A body/header filter rescans only the requests that arrived since its last answer.
  Every batch of captured rows previously re-read every retained body on the extension
  host.

## [0.12.3]

### Fixed

- Avoid reporting normal WebSocket socket cleanup as a connection error.
- Show WS/WSS in the Protocol column and publish the upstream server address as
  soon as the WebSocket handshake completes.
- Keep WebSocket smoke checks working with closed stdin and enforce a 30-second
  overall deadline, including connection setup.

### Added

- Real WebSocket echo smoke checks for httpbingo.org and echo.websocket.org,
  accepting welcome messages while still requiring an exact echo.
- WSS regression coverage for idle connections, message replay, upstream addresses
  and normal closure.

## [0.12.2]

### Fixed

- SOCKS5 HTTPS connections with client-side DNS resolution now use TLS SNI to select
  the interception certificate, avoiding hostname mismatches for domain requests.
- Filter HTTP/1 connection-specific response headers before forwarding to HTTP/2
  clients, preventing strict clients from rejecting captured HTTPS responses.
- Password fields (the composer's Basic auth) were drawn with the browser's default
  white box instead of the editor's input styling.
- Collapsing one JWT section collapsed every other JWT on the same side; each token now
  keeps its own state.

### Changed

- Copy Proxy Environment now produces one line containing only `https_proxy`,
  `http_proxy` and `all_proxy`, with SOCKS5 support and shell-specific quoting.
- The composer's Authorization tab puts its labels beside the fields instead of above
  them, sizes the type dropdown to its content, adds a show/hide toggle for the Basic
  auth password, and shows the `Authorization` header the request will send.
- A decoded JWT shows whether it is valid, not yet valid or expired (with how long ago
  or from now), lists its registered claims — issuer, subject, audience and the `iat` /
  `nbf` / `exp` times as local timestamps — and renders the header and the payload as
  labelled JSON trees instead of two unlabelled blocks. The token and the decoded JSON
  each have a copy button, and the signature is marked as unverified.

### Added

- SOCKS5 HTTP/HTTPS capture regression tests and real-site E2E coverage for both
  `socks5` and `socks5h`, including upstream certificate validation.

## [0.12.1]

### Changed

- Enable acceptance of any upstream certificate by default for decrypted connections;
  an explicit disabled setting still enforces certificate validation.

### Fixed

- Allow native text selection copying and context menus throughout traffic webviews.

## [0.12.0]

### Added

- Settings buttons to set VS Code's user proxy to the live capture port or remove
  the user proxy override, with capture-state feedback and unchanged TLS validation.
- An Undecrypted label for opaque CONNECT tunnels in the request list.
- `tapline.port` setting for the capture proxy port (default 3606). A busy port falls
  back to a free OS-assigned one; set it to 0 to always ask the OS for a free port.
- `tapline.ssl.noHosts` and `!`-prefixed patterns in `tapline.ssl.hosts` to exclude
  hosts from HTTPS decryption; excluded hosts are tunnelled opaquely.
- `tapline.ssl.noProxy` to append hostnames to NO_PROXY/no_proxy in captured
  terminals and debug sessions, on top of the host's own NO_PROXY.
- `tapline.ssl.insecureUpstream` to accept any upstream certificate on decrypted
  connections, for self-signed or expired development backends. Off by default: the
  client only ever sees the Tapline certificate, so upstream interception would
  otherwise go unnoticed.

### Changed

- Simplify the sidebar toolbar to Start/Stop, Clear, Traffic Panel and Settings;
  move less frequent actions into the overflow menu.
- Consolidate the sing-box patch series and scan the patched Go dependencies in CI.
- TLS decryption follows host inclusion/exclusion settings, keeping
  `tapline.ssl.hosts` at `["*"]` by default (unlike Charles's opt-in default).
  Excluded hosts keep their original TLS connection, including certificate pinning.
  There is no extra TLS probe or automatic retry/fallback after a handshake failure.

### Fixed

- Restore the previous VS Code user proxy when capture stops or the extension exits,
  follow live port changes, and display workspace proxy overrides explicitly.
- Preserve public CA trust for partially decrypted terminal and debug traffic with
  a combined PEM trust bundle.
- Keep shared capture alive when a window disconnects with unread IPC replies.
- Avoid marking completed passthrough tunnels as failed when the client closes
  before trailing TLS bytes reach the internal pipe.

## [0.11.0]

### Added

- Right-click context menu on traffic table rows with native commands: Replay,
  Compose (Edit & Resend), Open as Text, Copy (cURL, URL, response body), Compare,
  Toggle Mark, Edit Note, Add Breakpoint and Delete.
- Protocol version column in the sequence table and inspector badges displaying
  HTTP/1.1, HTTP/2.0 and HTTP/3.0. Supports sorting by protocol and query filters
  such as `proto:h2`, `version:2.0`, `http/1.1`.
- Quick filters on the toolbar for JSON, JS (JavaScript/TypeScript), HTML (web pages,
  excluding 4xx/5xx error templates and 3xx redirects) and WS (WebSocket connections).
- Multi-language HTTP client example suite in `examples/` for Go, Python, TypeScript
  and Java demonstrating GET, POST and DELETE with zero external dependencies and
  proxy environment support.

### Changed

- Replaced table row hover action buttons with the native context menu, freeing up
  horizontal space and improving table legibility.
- Increased default column widths for Method (82px) and Protocol (96px) to avoid
  text truncation on longer methods and HTTP version labels with sort indicators.
- Reorganized `src/` directory into modular subdirectories (`agent/`, `core/`,
  `extension/`, `shared/`, `utils/`, `webview/`, `test/`).

### Fixed

- Upgrading the extension starts and checks the new capture agent before stopping
  the previous version; startup failures keep the previous agent and traffic intact.
  Same-version and newer agents remain shared across windows to prevent restart loops.
- Full URL queries (e.g. `http://example.com/api`) in the search bar are no longer
  mistakenly parsed as protocol version filters.
- Preserved sidebar tree view multi-selection and folder/host deletion in the
  `tapline.delete` command.
- Fixed container query column definitions in narrow panes (≤760px) to prevent
  grid track misalignment and overflow.

## [0.10.0]

### Added

- Import cURL commands with curlconverter's WebAssembly parser, including multiline
  commands, UTF-8 data files, authentication, cookies and query data. Import warnings
  identify missing files, multipart file references and unsupported transport options.
- Selectable query parameters and headers, Basic/Bearer/custom authorization, and six
  composer body modes: none, form-data, x-www-form-urlencoded, raw, binary and GraphQL.
- Multipart text/file fields, binary file uploads, URL-encoded form descriptions and
  bulk editing, plus GraphQL query, variables and operation name fields.
- Debug and run sessions print the injected proxy and certificate environment
  variables to their debug console.
- Regression coverage for all 48 ReqBin cURL example entries, with documented import
  limitations and additional body serialization tests.

### Changed

- The request editor groups Params, Authorization, Headers and Body into tabs with
  content indicators. The request bar includes the method, URL and Send shortcut;
  raw JSON supports validation and formatting.
- Terminal environment settings preview resolved variables and explain each profile.
  Debug sessions use the built-in variable set for their configuration type.

### Fixed

- Import pasted multiline cURL commands and resolve data-file bodies; preserve explicit
  User-Agent removal and warn about unresolved multipart files.
- Linux ARM64 builds on Node 24 skip unused native parser installation; tests transform
  curlconverter through the same WASM parser replacement used by the extension build.

### Removed

- Shared capture mode and `tapline.isolateWindows`: each window now has its own capture
  session and an OS-assigned proxy port.
- `tapline.port`, `tapline.ssl.enabled`, `tapline.terminal.inject`,
  `tapline.debug.inject` and `tapline.debug.runtimes`. Ports are assigned automatically;
  HTTPS decryption and terminal/debug injection are enabled by default. Set
  `tapline.ssl.hosts` to `[]` to capture without decryption or a trusted certificate.
  `tapline.terminal.profiles` still controls terminal variable profiles.

## [0.9.0]

### Added

- _Tapline: Settings_ (also the gear icon in the traffic panel) opens global
  preferences in their own editor tab, with category navigation and bilingual
  (English/简体中文) search across setting names and descriptions.

### Changed

- Window isolation: by default each VS Code window gets its own capture data,
  controls and OS-assigned proxy port, while windows in the same extension storage
  environment still share one sing-box process and root CA. Closing a window removes
  its inlet and connections after a 3-second reconnect grace period; the last window
  shuts down the agent and core. Disable the new `tapline.isolateWindows` setting and
  reload to go back to a single shared capture session. Notes and markers now belong
  to the capture session instead of being shared globally across windows.
- Settings and rules are saved in VS Code extension global storage instead of
  `settings.json`, shared across projects in the same VS Code profile; existing
  explicit global settings are migrated once, and workspace-level settings are no
  longer used.
- MCP keeps one fixed shared endpoint; `list_sessions` lists the active windows, and
  all other MCP tools accept an optional `sessionId` (required once more than one
  window is active).

### Fixed

- The Settings panel's Close, Save and Clear buttons use the app's own button styling
  instead of the browser's default button appearance.

## [0.8.0]

### Added

- _Server IP_ column in the sequence table (also in the overview, the `ip:` filter
  term and HAR `serverIPAddress`): the upstream `ip:port` the response came from,
  reported by the core (patch 0008), or the tunnel target for CONNECT.
- Header, query, cookie and form rows can be selected and copied natively and carry a
  hover button that copies the single `name: value` line.

### Changed

- The sequence table shows one _URL_ column (scheme, host and path, with the TLS lock
  in the icon slot) instead of separate Host and Path columns; remembered column widths
  for the old columns are dropped.
- The inspector shows the request and the response side by side (stacked when the
  panel is narrow), each with its own tab strip: Overview / Raw / Params / Headers /
  Body for the request, Raw / Headers / Body (plus Frames and SSE Events) for the
  response, with method, protocol and status badges. The new _Raw_ tab renders the
  message as sent, with line numbers, coloured headers and pretty-printed JSON (Text
  shows it byte for byte). A button in the inspector header switches back to the
  single tab strip; the choice and the divider position are remembered.
- Cut, copy and paste (shortcuts, context menu and drops) are blocked inside the panel
  except in the name/value tables; the panel's own copy buttons are unaffected.

### Fixed

- Resizing columns to the right of the URL column moved the wrong boundary; the
  handle now sits on those columns' left edge and follows the pointer.
- `scripts/build-core.mjs` resets the submodule index before re-applying the patch
  series, so staged files no longer break the build.

## [0.7.0]

### Added

- Show request and response JSON as a collapsible field/value tree, with array
  indexes, child counts, and expand-all / collapse-all controls.
- Confirm single and bulk deletion of captured requests.

### Fixed

- Avoid extension-host startup crashes caused by automatically injecting
  `NODE_EXTRA_CA_CERTS`; retain extra CA trust for regular Node.js debugging.
- Render toolbar tooltips inside the webview, supporting hover and keyboard focus.

### Changed

- Show a text cURL button in the inspector and notifications after successful copies.
- Remove the redundant copy-URL inspector action and Show Traffic startup button.

## [0.6.1]

### Fixed

- Inject proxy and certificate environment variables into VS Code extension debugging
  sessions (`extensionHost` and `pwa-extensionHost`). Start capture before launching
  or restarting the debug session for the environment to take effect.

## [0.6.0]

### Added

- Copy proxy and certificate environment commands for Bash/Zsh, Fish, Nushell,
  CMD and PowerShell from the capture toolbar or startup notification, remembering
  the selected shell.
- Recorded setup and inspection walkthrough covering root certificate installation,
  HTTP requests, edit/resend, request diffs and schema-decoded gRPC fields.

### Fixed

- Prepare the root certificate identity before checking system trust.
- Recover from capture startup failures and bound agent handshake waits.
- Reuse compatible agent builds without restarting an active capture.
- Open request comparisons in the active editor group.
- Display stream message timestamps in local time.

### Changed

- Use Node.js 24 LTS for development and CI, and Azure Login v3 for publishing.

## [0.5.0]

### Added

- Compare replays with their original request from the inspector or row menu.
- Add session notes and star markers shared across VS Code windows.
- Copy retained response bodies from the inspector or row menu (Base64 for binary).
- Compare two captured requests in the native VS Code diff editor, with stable snapshots
  of request/response headers and bodies, formatted JSON, Base64 binary content and trailers.

## [0.4.0]

### Added

- Stream message tools for WebSocket, SSE and gRPC: search, per-message copy,
  pause display while capture continues, and follow latest. WebSocket adds direction
  filtering and resending complete outgoing messages on the original open connection,
  including binary payloads. gRPC messages appear before the stream finishes.
- Interception rules (`tapline.rules`, with an editor in the traffic panel): breakpoints
  hold a request or response so it can be edited before it continues, rewrite changes
  method / URL / status / headers / body, map local answers with a file or inline body,
  map remote sends the request to another origin, block refuses it, throttle adds
  latency and caps bandwidth. _Break on This URL_ adds a breakpoint from a request.
- Compose pane to send a request from scratch, and _Edit & Resend_ on a captured one.
- Filter query language (`status:5xx method:post host:api.* type:json size>10k dur>500
body:"…" header:name=value -term`, with a syntax popover), multi-select in the table
  (Cmd/Ctrl-click, Shift-click, Cmd/Ctrl+A) with copy-as-cURL / export HAR / delete for
  the selection, and a Statistics pane (per host, slowest and largest responses).
- Inspector: gzip / deflate / br / zstd response bodies are decoded; Pretty view for
  XML and HTML, inline image preview, multipart/form-data fields, decoded JWTs with
  expiry, and find-in-body with match navigation.
- End-to-end test suite (`npm run test:e2e`) that runs the extension in a real VS Code,
  wired into CI on macOS, Linux and Windows.
- The text document, MCP listings and `get_request` report applied rules, local
  responses, the upstream URL and paused state.

### Changed

- Interface typography now matches the VS Code workbench; body code retains the editor font.
- Bundle Wintun 0.14.1 for Windows capture.

### Fixed

- Resume and abort paused requests using the correct transaction identifier.

## [0.3.0]

### Added

- MCP endpoint served by the capture agent at `http://127.0.0.1:3607/mcp` (Streamable
  HTTP, `tapline.mcp.enabled` / `tapline.mcp.port`) exposing captured traffic to AI
  assistants: `status`, `list_requests`, `search`, `get_request`, `get_body`, `replay`,
  `send`, `export_har`, `start_capture`, `stop_capture`, `set_recording`, `clear`,
  `delete` and `tapline://requests/{id}` resources.
- _Tapline: Configure MCP Server…_ offers Cursor one-click install, the URL, an
  `mcp.json` snippet and a `claude mcp add` command.
- gRPC decoding: request and response bodies are split into their length-prefixed
  messages (gzip/deflate and gRPC-Web trailers handled) and decoded with the workspace's
  `.proto` files (`tapline.grpc.protoFiles`, watched for changes) or by field number when
  no schema matches. The inspector gets a _Messages_ body view, `grpc-status` colours the
  status dot and appears in Overview and the tree, the method column reads _gRPC_, and
  the text document and MCP `get_request` include the decoded messages.
- Sequence table: a `#` column with the capture sequence number, and draggable column
  widths (double-click a handle to reset); widths are remembered.

### Changed

- The traffic panel follows the VS Code font family, size and weight instead of
  hard-coded 11–12px text; code-like values use the editor font.
- Clearing the session restarts sequence numbers at 1.
- A window running a newer build replaces the shared capture agent automatically
  (restoring capture if it was running), so updates and rebuilds take effect without
  closing every window.

## [0.2.0]

### Changed

- One **Tapline** panel replaces the separate request, host and sequence views. The
  sidebar _Structure_ tree stays: clicking a request focuses it in the panel, clicking a
  host filters the panel to that host and shows its overview.
- The sequence table is virtualised and receives rows incrementally, so thousands of
  requests scroll and filter without stalling. Host summaries are computed from table rows
  instead of shipping full bodies to the webview.
- The inspector uses Overview, Request and Response tabs (plus Frames and SSE Events).
  Request and Response are single scrolling pages of collapsible Headers, Query, Cookies,
  Set-Cookie, Form, Trailers and Body sections.
- The panel is styled with VS Code theme variables and codicons and follows light, dark
  and high-contrast themes.

### Added

- Quick status chips (2xx / 3xx / 4xx / 5xx / pending / errors), a host chip, a
  CONNECT-tunnel toggle and `Cmd/Ctrl+F` to focus the filter.
- Inspector below or beside the table, switchable from the toolbar and remembered.
- Body viewer with Pretty JSON (syntax coloured), Text and Hex modes.
- Response trailers (gRPC status and friends) are shown.
- Keyboard navigation: ↑/↓ select, Enter opens as text, Esc clears the selection or
  filters, Delete (Cmd/Ctrl+Backspace) removes the selected request.
- "Show original" link from a replayed request to the request it replayed.

## [0.1.0]

### Added

- Capture HTTP, HTTPS, HTTP/2, HTTP/3, gRPC, WebSocket and SSE traffic through a bundled,
  patched sing-box core shared by all VS Code windows.
- Charles-style _Structure_ tree, _Sequence_ table and a detail panel with overview,
  timing waterfall, request and response contents, WebSocket frames and SSE events.
- Automatic injection of proxy and CA variables into new terminals and debug sessions,
  with per-runtime profiles (openssl, git, node, python, java, rust, deno, grpc).
- Root certificate install, trust and uninstall in the OS store on macOS, Windows and
  Linux; capture waits until the CA is trusted.
- Copy as cURL, copy URL, export HAR, replay, status-bar controls, English and
  Simplified Chinese UI.
- Platform-specific VSIX packages for macOS, Linux and Windows on x64 and arm64.
