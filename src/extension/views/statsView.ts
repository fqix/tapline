import * as vscode from 'vscode'
import type { AgentClient } from '../client'
import { TrafficView, type TrafficNode } from './trafficView'
import {
    aggregateStats,
    scopeMatcher,
    type StatsScope,
    type StatsSnapshot
} from '../../shared/stats'
import { dedupeSessions, type Transaction } from '../../shared/model'

const DEBOUNCE_MS = 300

/** Nonce-protected, fixed-height stats webview rendered below the traffic tree
 *  in the same sidebar container. The host owns scope and aggregation; the view
 *  only renders snapshots and reports "reset to all" clicks. */
export class StatsView implements vscode.WebviewViewProvider, vscode.Disposable {
    private readonly disposables: vscode.Disposable[] = []
    private view?: vscode.WebviewView
    private timer?: NodeJS.Timeout
    private scope: StatsScope = { kind: 'all' }
    private projectHosts = new Map<string, string[]>()
    /** When the current capture started, 0 when stopped. */
    private captureStart = 0

    constructor(
        private client: AgentClient,
        private readonly treeView: vscode.TreeView<TrafficNode>,
        private readonly projectHostsFor: (id: string) => Promise<string[]>
    ) {
        this.disposables.push(
            client.onEvent(() => this.schedulePost()),
            treeView.onDidChangeSelection((event) => this.onSelection(event.selection))
        )
    }

    async resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        token: vscode.CancellationToken
    ): Promise<void> {
        this.view = webviewView
        webviewView.webview.options = { enableScripts: true }
        webviewView.webview.html = this.html()
        this.disposables.push(
            webviewView.onDidDispose(() => {
                this.view = undefined
            }),
            webviewView.webview.onDidReceiveMessage((message) => {
                if (message.type === 'statsScope' && message.scope === 'all') {
                    this.scope = { kind: 'all' }
                    void this.postStats()
                }
            })
        )
        void this.postStats()
    }

    private onSelection(selection: readonly TrafficNode[]) {
        if (!selection.length) {
            this.scope = { kind: 'all' }
        } else {
            const node = selection[selection.length - 1]
            if (node.kind === 'host') this.scope = { kind: 'host', host: node.host }
            else if (node.kind === 'session') this.scope = { kind: 'session', id: node.id }
            else if (node.kind === 'project') this.scope = { kind: 'project', id: node.id }
            else this.scope = { kind: 'all' }
        }
        void this.postStats()
    }

    private schedulePost() {
        if (this.timer) return
        this.timer = setTimeout(() => {
            this.timer = undefined
            void this.postStats()
        }, DEBOUNCE_MS)
    }

    private async postStats() {
        if (!this.view) return
        const running = this.client.running
        if (running && !this.captureStart) this.captureStart = Date.now()
        if (!running) this.captureStart = 0
        const duration = running ? Date.now() - this.captureStart : 0
        let matches: (t: Transaction) => boolean
        if (this.scope.kind === 'session') {
            matches = scopeMatcher(this.scope, dedupeSessions(this.client.sessions?.() ?? []))
        } else if (this.scope.kind === 'project') {
            let hosts = this.projectHosts.get(this.scope.id)
            if (hosts === undefined) {
                hosts = await this.projectHostsFor(this.scope.id)
                this.projectHosts.set(this.scope.id, hosts)
            }
            matches = scopeMatcher(this.scope, [], hosts)
        } else {
            matches = scopeMatcher(this.scope)
        }
        const snapshot: StatsSnapshot = aggregateStats(
            this.scope,
            [...this.client.transactions.values()],
            matches,
            running,
            duration
        )
        void this.view.webview.postMessage({ type: 'stats', snapshot })
    }

    private html() {
        const nonce = String(Math.random())
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Tapline Stats</title>
<style>
  html, body { margin: 0; height: 138px; overflow: hidden; font: 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: var(--vscode-foreground); }
  body { overflow-y: auto; overflow-x: hidden; background: var(--vscode-widget-background); border-top: 1px solid var(--vscode-panel-border); }
  .wrap { padding: 6px 8px 2px; }
  .head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; font-size: 12px; font-weight: 600; }
  .scope { color: var(--vscode-descriptionForeground); cursor: pointer; text-decoration: underline; }
  .scope:hover { color: var(--vscode-link); }
  .state { margin-left: auto; font-weight: 400; }
  .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 4px; background: var(--vscode-testing-iconPassed); }
  .dot.stopped { background: var(--vscode-list-errorForeground); }
  .tiles { display: flex; gap: 8px; margin-bottom: 8px; overflow-x: auto; }
  .tile { min-width: 78px; border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 4px 6px; background: var(--vscode-sidePanel-headerBackground); }
  .tile .v { font-size: 13px; font-weight: 700; }
  .tile .l { color: var(--vscode-descriptionForeground); font-size: 10px; }
  .tile .v.err { color: var(--vscode-list-errorForeground); }
  .sec { border-top: 1px solid var(--vscode-panel-border); padding-top: 6px; margin-bottom: 8px; }
  .sec:last-child { margin-bottom: 0; }
  .sec-title { font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; color: var(--vscode-descriptionForeground); margin-bottom: 4px; display: flex; justify-content: space-between; }
  .bar { height: 8px; border-radius: 4px; background: var(--vscode-list-hoverBackground); overflow: hidden; }
  .bar > div { height: 100%; }
  .b2 { background: var(--vscode-charts-green); }
  .b3 { background: var(--vscode-charts-blue); }
  .b4 { background: var(--vscode-charts-yellow); }
  .b5 { background: var(--vscode-charts-red); }
  .row { display: flex; justify-content: space-between; gap: 6px; margin-bottom: 3px; font-size: 11px; }
  .row .h { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--vscode-descriptionForeground); }
  .row .n { font-variant-numeric: tabular-nums; min-width: 24px; text-align: right; }
  .pct { color: var(--vscode-descriptionForeground); font-size: 10px; min-width: 30px; text-align: right; }
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <span class="scope" id="scope">All traffic</span>
    <span class="state" id="state"><span class="dot" id="dot"></span>Capturing</span>
  </div>
  <div class="tiles">
    <div class="tile"><div class="v" id="req">0</div><div class="l">Requests</div></div>
    <div class="tile"><div class="v" id="inflight">0</div><div class="l">In flight</div></div>
    <div class="tile"><div class="v err" id="errors">0</div><div class="l">Errors</div></div>
    <div class="tile"><div class="v" id="sent">0 B</div><div class="l">Sent</div></div>
    <div class="tile"><div class="v" id="received">0 B</div><div class="l">Received</div></div>
    <div class="tile"><div class="v" id="elapsed">00:00</div><div class="l">Duration</div></div>
  </div>
  <div class="sec">
    <div class="sec-title"><span>Status</span><span id="statusHint"></span></div>
    <div class="row"><span class="h">2xx</span><div class="bar"><div class="b2" id="b2" style="width:0%"></div></div><span class="n" id="n2">0</span><span class="pct" id="p2">0%</span></div>
    <div class="row"><span class="h">3xx</span><div class="bar"><div class="b3" id="b3" style="width:0%"></div></div><span class="n" id="n3">0</span><span class="pct" id="p3">0%</span></div>
    <div class="row"><span class="h">4xx</span><div class="bar"><div class="b4" id="b4" style="width:0%"></div></div><span class="n" id="n4">0</span><span class="pct" id="p4">0%</span></div>
    <div class="row"><span class="h">5xx</span><div class="bar"><div class="b5" id="b5" style="width:0%"></div></div><span class="n" id="n5">0</span><span class="pct" id="p5">0%</span></div>
  </div>
  <div class="sec">
    <div class="sec-title">Top hosts</div>
    <div id="hosts">—</div>
  </div>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi()
  const scopeEl = document.getElementById('scope')
  const stateEl = document.getElementById('state')
  const dotEl = document.getElementById('dot')
  const set = (id: string, value: string) => { const el = document.getElementById(id); if (el) el.textContent = value }
  window.addEventListener('message', (event: MessageEvent) => {
    const { snapshot } = (event.data || {})
    if (!snapshot) return
    const label = snapshot.scope.kind === 'all' ? 'All traffic' : 'Scope: ' + String(snapshot.scope.host ?? snapshot.scope.id ?? '') + ' — ' + snapshot.requests + ' reqs'
    if (scopeEl) scopeEl.textContent = label
    const running = !!snapshot.running
    if (stateEl) stateEl.textContent = (running ? 'Capturing' : 'Stopped') + (snapshot.duration ? ' · ' + formatDuration(snapshot.duration) : '')
    if (dotEl) dotEl.className = 'dot' + (running ? '' : ' stopped')
    const total = snapshot.requests || 1
    set('req', String(snapshot.requests))
    set('inflight', String(snapshot.inflight))
    set('errors', String(snapshot.errors))
    set('sent', formatBytes(snapshot.sent))
    set('received', formatBytes(snapshot.received))
    const status = snapshot.status || {}
    const bars = [['b2','n2','p2','2xx'],['b3','n3','p3','3xx'],['b4','n4','p4','4xx'],['b5','n5','p5','5xx']]
    for (const [bid, nid, pid, key] of bars) {
      const count = status[key] || 0
      const pct = total ? Math.round((count / total) * 100) : 0
      const bar = document.getElementById(bid); if (bar) bar.style.width = pct + '%'
      const ne = document.getElementById(nid); if (ne) ne.textContent = String(count)
      const pe = document.getElementById(pid); if (pe) pe.textContent = pct + '%'
    }
    const hostsEl = document.getElementById('hosts')
    if (hostsEl) {
      const hosts = (snapshot.hosts || []).slice(0, 3)
      hostsEl.textContent = hosts.length ? hosts.map((h) => h.host + ' (' + h.requests + ')').join('   ') : '—'
    }
  })
  scopeEl?.addEventListener('click', () => {
    vscode.postMessage({ type: 'statsScope', scope: 'all' })
  })
  function formatDuration(ms: number){ const s=Math.floor(ms/1000); const m=Math.floor(s/60); return (m%60).toString().padStart(2,'0')+':'+(s%60).toString().padStart(2,'0')}
  function formatBytes(b: number){ if(!b) return '0 B'; const k=1024; const sizes=['B','KB','MB','GB']; const i=Math.floor(Math.log(b)/Math.log(k)); return Number((b/Math.pow(k,i)).toFixed(2))+' '+sizes[i]}
</script>
</body>
</html>`
    }

    dispose() {
        clearTimeout(this.timer)
        for (const d of this.disposables) d.dispose()
    }
}
