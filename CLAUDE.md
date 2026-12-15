# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Tapline is a VS Code extension that captures, inspects, rewrites and replays HTTP(S), HTTP/2,
HTTP/3, gRPC, WebSocket and SSE traffic through a local proxy. TypeScript (extension, agent,
React webview) plus a Go inspection engine embedded in a patched sing-box.

## Commands

Requires Node 24 (`.nvmrc`; `engines` is `>=24 <25`), Go (toolchain pinned in
`third_party/patches/sing-box/pin.json`, `TAPLINE_GO` overrides the executable) and the
`third_party/sing-box` submodule.

```sh
nvm use
git submodule update --init --recursive
npm ci --ignore-scripts && npm rebuild esbuild   # always --ignore-scripts; see below
npm run core:build        # patch + build sing-box into core/<platform>-<arch>/
npm run build             # esbuild -> dist/ (extension.js, agent.js, webview.js)
npm run watch             # same, unminified, rebuilds on change
npm run typecheck         # two tsc projects: root (node) and src/webview (DOM)
npm run format:check      # prettier; `npm run format` to fix
npm test                  # vitest: unit + integration against the built core
npm run core:test         # go test -race, vet and govulncheck (patched sing-box + engine)
npm run test:e2e          # real VS Code (mocha tdd); needs `core:build` first (builds the extension itself)
npm run package           # VSIX for this platform (`package:all` for all six)
```

Single tests:

```sh
npx vitest run src/test/core/rules.test.ts          # one file
npx vitest run src/test/core/rules.test.ts -t 'filters by method'   # by test name
cd engine && go test -race -run TestName ./...      # engine only, no sing-box checkout needed
```

CI order (`.github/workflows/ci.yml`): `format:check` → `typecheck` → `core:build` →
`core:test` → `build` → `test` → `test:e2e`. There is no ESLint; prettier and `tsc` are the
only static checks. F5 launches the extension development host (runs `npm run build` first).
CI runs on its own only for pull requests and pushes to `main`; run it on another branch with
`gh workflow run CI --ref <branch>`. Pull requests merge by comment
(`.github/workflows/lgtm.yml`, which only calls the shared workflow in `fqix/.github`: change it
there): `/lgtm` plus `/approve` from someone with write access, then it waits for the checks and
merges with a merge commit. `/lgtm` also approves the pull request as github-actions
(the repository's Actions settings must allow it); a push or `/lgtm cancel` dismisses that.

Things that bite:

- **Integration tests skip silently without the core.** Suites wrapped in `describeCore`
  (`existsSync(CORE) ? describe : describe.skip`) need
  `core/<platform>-<arch>/sing-box`; run `npm run core:build` first or a green run proves
  little. `TAPLINE_TEST_CORE` points at another binary.
- **`core:build` and `core:test` wipe the submodule.** They `git reset`, force-checkout and
  `git clean -fdx` `third_party/sing-box` before applying the patch series; uncommitted
  edits there are lost.
- **`npm ci --ignore-scripts`** is deliberate: curlconverter's native tree-sitter addons do
  not build on every Node 24 target. Its `Parser.js` is swapped for the WASM-backed
  `src/utils/curlParser.ts` by a resolver plugin that exists twice, in `esbuild.mjs` and
  `vitest.config.mts`; change both together. Adding or bumping a package is
  `npm install --ignore-scripts <pkg>` with the lockfile committed; CI installs strictly from
  it.
- **All npm packages are `devDependencies`.** esbuild bundles everything and the VSIX is
  packed with `--no-dependencies`, so a runtime `dependencies` entry would not ship.
- Plain `vsce package` does not stage the core; use `scripts/package.mjs`.

## Architecture

Three processes, two IPC protocols:

```
VS Code window (extension host)          src/extension  -> dist/extension.js
   │  NDJSON over Unix socket / named pipe   (src/agent/protocol.ts)
shared Node agent, one per storage dir   src/agent      -> dist/agent.js
   │  4-byte length-prefixed JSON on the core's stdin/stdout   (src/core/inspector.ts ⇄ engine/internal/ipc)
patched sing-box core                    third_party/sing-box + patches, embedding engine/
```

**Extension host** (`src/extension`). `AgentClient` (`client.ts`) dials the agent's socket
(`pipePath`, a hash of `PROTOCOL` + the global storage directory) and spawns `dist/agent.js`
if nobody answers. It keeps a local mirror of transactions so tree views and document
providers read synchronously; the agent stays the source of truth. `index.ts` wires commands;
`panels/trafficPanel.ts` hosts the webview; `environment/` injects proxy and CA variables
into terminals and debug sessions and handles OS certificate trust.

**Agent** (`src/agent/main.ts`). One process shared by every window of the same extension
storage. Each window is a _session_ (`vscode.env.sessionId`) with its own `Engine`, traffic
and proxy port. `SharedCore` runs a single sing-box process and gives each session a dynamic
loopback inlet, routing core callbacks to the right `Engine` by inlet tag. The agent also
serves the MCP endpoint (`src/agent/mcp`, stateless Streamable HTTP on loopback; tools call
back into the same `dispatch` the windows use). It exits a few seconds after the last client
disconnects. An extension with a higher release version upgrades a running agent by
starting a staged agent on a temporary pipe, health-checking it, retiring the old one, then
`promote`. A same-version rebuild does not: the running agent is reused, so changes under
`src/agent` or `src/core` only take effect once every window sharing the storage directory
has closed and the agent has exited.

**Engine** (`src/core/engine.ts`). Implements the inspector's `Handlers`: turns
connect/request/response/frame callbacks into `Transaction` records, applies rules
(`src/core/rules.ts`), holds breakpoints, decodes gRPC/SSE, and emits `Event`s. It runs in
two modes: with a backend (`SharedCore`, production) or standalone with its own `Inspector`
— the mode `startEngine()` in `src/test/helpers/helpers.ts` uses for integration tests.

**Core.** Upstream sing-box at the pinned revision plus the patch series in
`third_party/patches/sing-box/`. The capture logic is not in the patches: it is the
standalone Go module `engine/` (goproxy + quic-go, does not import sing-box), pulled in via a
`replace` directive. So:

- Editing `engine/` needs no patch work; rebuild with `npm run core:build`.
- Editing the glue inside sing-box means re-exporting `0001-tapline-core.patch` from a real
  commit (`git format-patch --full-index --binary`); follow
  `third_party/patches/sing-box/README.md`.
- `engine/go.mod` dependency versions must be mirrored in the patched `go.mod`/`go.sum`.
- The controller protocol is documented in `engine/README.md`. A frame change touches both
  `src/core/inspector.ts` and `engine/internal/ipc`.

**Protocol versioning.** Bump `PROTOCOL` in `src/agent/protocol.ts` whenever the
window⇄agent wire format changes; it is part of the socket path, so stale agents are never
reused.

**Shared code.** `src/shared` and most of `src/utils` are imported by the agent, the
extension host and the webview. The webview project typechecks with DOM libs and no Node
types, so any file it imports (directly or transitively) must stay free of `node:` and
`vscode` imports; `src/utils/curlParser.ts` is the Node-only exception. `src/shared/model.ts`
holds the cross-process types (`Transaction`, `Rule`, `Settings`, `Event`, `AgentState`) and
pure helpers (`toCurl`, `toHAR`, `applyRuleChange`, fuzz markers).

**Webview** (`src/webview`, React 19, bundled as an IIFE). Talks to `TrafficPanel` only
through `HostMessage` / `PanelMessage` in `src/webview/types/messages.ts`. The host sends
lightweight `Row` projections for the table and full transactions on demand.

### Settings are not VS Code configuration

`package.json` has no `contributes.configuration`. Preferences live in the extension's
`globalState` under `preferences.<key>` (`src/extension/preferences.ts`), validated against
`preferenceSchema` in `src/shared/preferences.ts`, and are polled so changes made in another
window propagate. Adding a setting touches:

1. `preferenceSchema` (`src/shared/preferences.ts`) — type, default, description.
2. `preferenceDescriptions` (same file) — the `en`/`zh` help text. The settings webview reads
   it without a fallback and no test covers it, so a missing entry crashes the Settings tab.
3. `settingsCatalog` (`src/webview/lib/settingsCatalog.ts`) — category plus `en`/`zh` labels.
   `settingsCatalog.test.ts` fails if its keys differ from the schema's.
4. If the agent needs it: `Settings`/`defaultSettings` in `src/shared/model.ts` and the
   mapping in `AgentClient.settings()`.

Rules are a preference too (`rules`), so the window owns their storage. A rule change that
originates in the agent (MCP tools) is applied at once, broadcast as a `rules` event, and
kept only if a window stores it and answers `rulesSaved`; otherwise it is rolled back.

### Localisation

English and 简体中文, in three places:

- `package.nls.json` / `package.nls.zh-cn.json` — `%key%` placeholders in `package.json`.
- `vscode.l10n.t('English text')` in the extension host, translated in
  `l10n/bundle.l10n.zh-cn.json` (the English string is the key).
- Webview strings: `t('key')` reads `window.__strings`, filled from `panelStrings()` in
  `trafficPanel.ts`; settings labels and descriptions carry `en`/`zh` inline in
  `settingsCatalog` and `preferenceDescriptions`.

`README.md` and `README.zh-CN.md` are kept in step, and user-visible changes go under
`[Unreleased]` in `CHANGELOG.md` (Keep a Changelog).

## Tests

- `src/test/**` and co-located `src/webview/**/*.test.ts` run under vitest in Node. Nothing
  mocks `vscode` globally: each extension test declares its own `vi.mock('vscode', ...)`,
  and `src/test/helpers/vscodeMock.ts` is a fuller stand-in used by the tree-view test.
- Agent tests bundle `src/agent/main.ts` with esbuild and spawn it as a real process.
- `src/e2e` runs inside a real VS Code via `scripts/e2e.mjs`, which also builds the
  `examples/h3-probe` Go binary and a scratch workspace with TLS decryption off (no CA
  trust needed). `node scripts/e2e.mjs --build-only` compiles without launching.

## Style

Prettier: 4 spaces (2 for YAML), no semicolons, single quotes, width 100, no trailing
commas. Code comments are English and explain why, not what.
