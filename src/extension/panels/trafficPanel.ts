import { preferences } from '../preferences'
import * as vscode from 'vscode'
import { randomBytes } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { importCurl } from '../../utils/curl'
import { loadWordlist, MAX_LINES, startFuzz, type FuzzRun, type Wordlist } from '../fuzzing'
import type { AgentClient } from '../client'
import { DEFAULT_WORDLISTS } from '../../shared/defaultWordlists'
import { bypassVariants } from '../../shared/bypass'
import { NOISE_GROUPS, noisePatternsPreferenceKey, noiseTokenKey } from '../../shared/noise'
import { isTargetRequest } from '../../shared/targets'
import type {
    BreakpointEdit,
    ComposeRequest,
    Rule,
    Session,
    TrafficAnalysis,
    Transaction
} from '../../shared/model'
import { analyzeTraffic, type AnalysisMode } from '../llmAnalysis'
import { searchTransactions } from '../../utils/search'
import {
    toRow,
    type ComposeDraft,
    type HostMessage,
    type MatrixCell,
    type MatrixSpec,
    type OOBEndpoint,
    type OOBInteraction,
    type Pane,
    type PanelMessage
} from '../../webview/types/messages'
import { HighlightColor } from '../../shared/model'

function newEndpointId(): string {
    return `oob${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** The subset of an interactsh poll result the panel reads. */
interface OobInteractionPayload {
    id?: string
    protocol?: string
    raw?: string
    timestamp?: string
    http?: { method: string; path: string; headers?: Record<string, string>; body?: string }
}

/** `within` contains `path`, following symlinks so a link cannot lead out of it. */
async function contains(within: string, path: string): Promise<boolean> {
    const [root, target] = await Promise.all([
        realpath(within),
        // The file may not exist; resolve the nearest existing ancestor instead.
        realpath(path).catch(async () => resolve(await realpath(dirname(path)), basename(path)))
    ])
    const step = relative(root, target)
    return step !== '' && !step.startsWith('..') && !isAbsolute(step)
}

/**
 * `-d @file` in an imported curl command. The command is pasted text — often copied
 * from a browser, a chat or documentation — so the file it names is untrusted input:
 * reads are confined to the open workspace folders, and an absolute path is accepted
 * only when it points inside one of them. Anything else is reported, never read.
 */
export async function readWorkspaceFile(name: string): Promise<Buffer | undefined> {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)
    for (const folder of folders) {
        const path = resolve(folder, name)
        try {
            if (!(await contains(folder, path))) continue
            return await readFile(path)
        } catch {
            // Try the next folder.
        }
    }
    return undefined
}

export interface PanelActions {
    compareOriginal(id: string): Promise<void>
    editNote(id: string): Promise<void>
    toggleMark(id: string): Promise<void>
    copyResponse(id: string): Promise<void>
    compare(ids: string[]): Promise<void>
    copyCurl(ids: string[]): Promise<void>
    /** Group the selected requests as one ordered flow for MCP clients. */
    sendContext(ids: string[]): Promise<void>
    replay(id: string): Promise<Transaction>
    compose(request: ComposeRequest): Promise<Transaction>
    /** Fuzzed requests are sent without a progress notification per payload. */
    fuzz(request: ComposeRequest): Promise<Transaction>
    openText(id: string): Promise<void>
    openBody(id: string, side: 'request' | 'response'): Promise<void>
    delete(ids: string[]): Promise<void>
    exportHar(ids: string[]): Promise<void>
    saveRules(rules: Rule[]): Promise<void>
    resume(id: string, edit: BreakpointEdit): Promise<void>
    abort(id: string): Promise<void>
    saveSessions(sessions: Session[]): Promise<void>
    composeWithSession(session: Session | undefined, request: ComposeRequest): Promise<Transaction>
}

/**
 * The single Tapline webview: a sequence table with an inspector for the selected
 * request. Rows arrive incrementally; the full record is pushed only for the selection.
 */
export class TrafficPanel implements vscode.Disposable {
    private panel?: vscode.WebviewPanel
    /** Messages sent before the page reported `ready` would be lost; they are replayed after it. */
    private queued: HostMessage[] = []
    private ready = false
    private selected?: string
    private dirty = new Set<string>()
    private rowsTimer?: NodeJS.Timeout
    private disposables: vscode.Disposable[] = []
    /** Transactions already revealed for a breakpoint, so updates do not steal focus twice. */
    private revealed = new Set<string>()
    /** Wordlists loaded for the fuzzer, keyed by path; built-ins are always present. */
    private fuzzLists = new Map<string, Wordlist>(
        DEFAULT_WORDLISTS.map((list) => [
            list.path,
            { path: list.path, lines: list.words.length, words: list.words }
        ])
    )
    private fuzzRun?: FuzzRun
    private readonly analysisQueue: string[] = []
    private readonly analysisQueued = new Set<string>()
    private readonly analysisStarted = new Set<string>()
    private readonly analysisModes = new Map<string, string>()
    private readonly analysisManual = new Set<string>()
    private readonly analysisResults = new Map<
        string,
        { analyzing?: boolean; error?: string; result?: TrafficAnalysis }
    >()
    private analyzing = false

    /** OOB endpoints and interactions. */
    private oobEndpoints: OOBEndpoint[] = []
    private oobMainId?: string
    private oobInteractions: OOBInteraction[] = []
    private oobPolling = false
    private oobPollTimer?: NodeJS.Timeout

    constructor(
        private context: vscode.ExtensionContext,
        private client: AgentClient,
        private actions: PanelActions
    ) {
        this.disposables.push(
            client.onEvent((event) => {
                if (event.type === 'transaction') {
                    const t = event.transaction
                    this.enqueueAnalysis(t)
                    if (!this.panel) return
                    this.dirty.add(t.id)
                    this.scheduleRows()
                    if (t.id === this.selected) this.post({ type: 'detail', transaction: t })
                    if (t.paused && !this.revealed.has(`${t.id}:${t.paused}`)) {
                        this.revealed.add(`${t.id}:${t.paused}`)
                        this.focus(t.id, vscode.ViewColumn.Active, true)
                    } else if (!t.paused && t.state !== 'pending') {
                        this.revealed.delete(`${t.id}:request`)
                        this.revealed.delete(`${t.id}:response`)
                    }
                } else if (event.type === 'removed') {
                    for (const id of event.ids) {
                        this.analysisResults.delete(id)
                        this.analysisModes.delete(id)
                        this.analysisStarted.delete(id)
                        this.analysisQueued.delete(id)
                        this.analysisManual.delete(id)
                        this.dirty.add(id)
                        this.revealed.delete(`${id}:request`)
                        this.revealed.delete(`${id}:response`)
                    }
                    this.scheduleRows()
                } else if (event.type === 'state') this.postAll()
            }),
            preferences.onDidChange((change) => {
                if (change.affectsConfiguration('tapline.rules')) this.postRules()
                if (change.affectsConfiguration('tapline.filter')) this.postNoise()
                if (change.affectsConfiguration('tapline.targets')) this.postTargets()
                if (change.affectsConfiguration('tapline.sessions')) this.postSessions()
                if (
                    change.affectsConfiguration('tapline.mcp.enabled') ||
                    change.affectsConfiguration('tapline.mcp.analysisTrigger') ||
                    change.affectsConfiguration('tapline.mcp.analysisMode') ||
                    change.affectsConfiguration('tapline.mcp.llmApiBaseUrl') ||
                    change.affectsConfiguration('tapline.mcp.analysisScope') ||
                    change.affectsConfiguration('tapline.targets')
                )
                    this.analyzeExisting()
            })
        )
    }

    /** Open the composer (optionally prefilled), the rules editor or the statistics. */
    showPane(pane: Pane, draft?: ComposeDraft, column = vscode.ViewColumn.Active) {
        this.ensure(column)
        this.post({ type: 'pane', pane, draft })
    }

    /** Open (Re)Play with a captured request prefilled as the fuzz base. */
    showFuzzer(draft?: ComposeDraft) {
        this.ensure()
        if (!this.fuzzRun)
            this.post({ type: 'fuzzStatus', running: false, done: 0, total: 0, reset: true })
        this.post({ type: 'pane', pane: 'composer', draft })
    }

    /** Try gobypass403-style path, method and header variants for a 401/403 request. */
    runBypass(request: ComposeRequest) {
        if (this.fuzzRun) throw new Error(vscode.l10n.t('Fuzzing is already running'))
        const run = startFuzz({
            lists: [],
            targets: [],
            request,
            variants: bypassVariants(request),
            send: (next) => this.actions.fuzz(next),
            report: (status) => this.post({ type: 'fuzzStatus', ...status })
        })
        this.fuzzRun = run
        void run.finished.finally(() => {
            if (this.fuzzRun === run) this.fuzzRun = undefined
        })
    }

    private postRules() {
        this.post({ type: 'rules', rules: this.client.rules() })
    }

    private postTargets() {
        this.post({ type: 'targets', targets: preferences.get<string[]>('targets', []) })
    }

    private postSessions() {
        this.post({ type: 'sessions', sessions: this.client.sessions() })
    }

    /** Which noise patterns are hidden. */
    private postNoise() {
        this.post({
            type: 'noise',
            groups: Object.fromEntries(
                NOISE_GROUPS.flatMap((group) => {
                    const selected = new Set(
                        preferences.get<string[]>(
                            noisePatternsPreferenceKey(group.id),
                            group.tokens
                        )
                    )
                    return [
                        [group.id, true],
                        ...group.tokens.map((token) => [
                            noiseTokenKey(group.id, token),
                            selected.has(token)
                        ])
                    ]
                })
            )
        })
    }

    private postFuzzFiles() {
        this.post({
            type: 'fuzzFiles',
            files: [...this.fuzzLists.values()].map(({ path, lines, error }) => ({
                path,
                lines,
                error
            }))
        })
    }

    show(column = vscode.ViewColumn.Active) {
        this.ensure(column)
    }

    /** Select a request and scroll it into view; `reveal` also brings the panel forward. */
    focus(id: string, column = vscode.ViewColumn.Active, reveal = false) {
        this.ensure(column, reveal)
        this.selected = id
        this.post({ type: 'focus', id })
        this.postDetail()
    }

    /** Filter the table to one host and show its overview. */
    showHost(host: string, column = vscode.ViewColumn.Active) {
        this.ensure(column)
        this.post({ type: 'host', host })
    }

    /** Filter the table to requests matching a configured target pattern. */
    showTarget(target: string, column = vscode.ViewColumn.Active) {
        this.ensure(column)
        this.post({ type: 'host', host: target, target: true })
    }

    clearHost(column = vscode.ViewColumn.Active) {
        if (!this.panel) return
        this.panel.reveal(column, true)
        this.post({ type: 'clearHost' })
    }

    private postAll() {
        this.analyzeExisting()
        clearTimeout(this.rowsTimer)
        this.rowsTimer = undefined
        this.dirty.clear()
        this.post({
            type: 'rows',
            rows: [...this.client.transactions.values()].map((transaction) =>
                this.toTrafficRow(transaction)
            ),
            reset: true
        })
        this.postDetail()
        this.post({ type: 'oobEndpoints', endpoints: this.oobEndpoints })
        this.post({ type: 'oobPolling', running: this.oobPolling })
    }

    private analyzeExisting() {
        for (const transaction of this.client.transactions.values())
            this.enqueueAnalysis(transaction)
    }

    /** Analyze one request on demand, regardless of the automatic analysis mode. */
    analyze(id: string) {
        const transaction = this.client.transactions.get(id)
        if (!transaction) return
        const config = this.analysisConfig()
        if (!config.enabled)
            throw new Error(vscode.l10n.t('Enable MCP in Settings to analyze traffic.'))
        if (config.mode !== 'metadata' && config.mode !== 'full')
            throw new Error(vscode.l10n.t('Choose an analysis content other than Off in Settings.'))
        if (this.analysisQueued.has(id) || this.analysisStarted.has(id)) return
        this.analysisResults.delete(id)
        this.analysisModes.delete(id)
        this.analysisManual.delete(id)
        this.enqueueAnalysis(transaction, true)
    }

    retryAnalysis(id = this.selected) {
        if (id) this.analyze(id)
    }

    private analysisConfig() {
        const enabled = preferences.get<boolean>('mcp.enabled', true)
        const trigger = preferences.get<string>('mcp.analysisTrigger', 'auto')
        const requestLimit = preferences.get<number>('mcp.analysisRequestLimit', 15)
        const mode = preferences.get<string>('mcp.analysisMode', 'off')
        const endpoint = preferences.get<string>('mcp.llmApiBaseUrl', 'http://127.0.0.1:9931/v1')
        const timeoutSeconds = preferences.get<number>('mcp.timeoutSeconds', 60)
        const scope = preferences.get<string>('mcp.analysisScope', 'targets')
        const targets = preferences.get<string[]>('targets', [])
        return {
            enabled,
            trigger,
            requestLimit,
            mode,
            endpoint,
            timeoutSeconds,
            scope,
            targets,
            key: JSON.stringify([mode, endpoint, timeoutSeconds, scope, targets])
        }
    }

    private enqueueAnalysis(transaction: Transaction, manual = false) {
        const config = this.analysisConfig()
        const supported = config.mode === 'metadata' || config.mode === 'full'
        const matchesScope =
            config.scope === 'all' ||
            (config.scope === 'targets' &&
                isTargetRequest(transaction.host, transaction.path, config.targets))
        const allowed =
            config.enabled && supported && (manual || (config.trigger === 'auto' && matchesScope))
        if (!allowed) {
            const clear =
                !this.analysisStarted.has(transaction.id) &&
                (!config.enabled ||
                    !supported ||
                    (config.trigger === 'auto' &&
                        !matchesScope &&
                        !this.analysisManual.has(transaction.id)))
            if (
                clear &&
                (this.analysisResults.has(transaction.id) || this.analysisModes.has(transaction.id))
            ) {
                this.analysisResults.delete(transaction.id)
                this.analysisModes.delete(transaction.id)
                this.analysisManual.delete(transaction.id)
                this.dirty.add(transaction.id)
                this.scheduleRows()
            }
            return
        }
        if (
            transaction.state === 'pending' ||
            this.analysisQueued.has(transaction.id) ||
            this.analysisStarted.has(transaction.id) ||
            (!manual && this.analysisModes.get(transaction.id) === config.key)
        )
            return
        if (manual) this.analysisManual.add(transaction.id)
        this.analysisStarted.add(transaction.id)
        this.analysisQueued.add(transaction.id)
        this.analysisQueue.push(transaction.id)
        this.analysisResults.set(transaction.id, { analyzing: true })
        this.dirty.add(transaction.id)
        this.scheduleRows()
        void this.runAnalysisQueue()
    }

    private async runAnalysisQueue() {
        if (this.analyzing) return
        this.analyzing = true
        try {
            const workers = Math.min(
                10,
                Math.max(1, Math.floor(this.analysisConfig().requestLimit || 1))
            )
            await Promise.all(Array.from({ length: workers }, () => this.drainAnalysisQueue()))
        } finally {
            this.analyzing = false
            if (this.analysisQueue.length) void this.runAnalysisQueue()
        }
    }

    private async drainAnalysisQueue() {
        while (this.analysisQueue.length) {
            const id = this.analysisQueue.shift()!
            this.analysisQueued.delete(id)
            await this.runAnalysis(id)
        }
    }

    private async runAnalysis(id: string) {
        const transaction = this.client.transactions.get(id)
        const config = this.analysisConfig()
        const manual = this.analysisManual.has(id)
        const supported = config.mode === 'metadata' || config.mode === 'full'
        const matchesScope =
            config.scope === 'all' ||
            (config.scope === 'targets' &&
                !!transaction &&
                isTargetRequest(transaction.host, transaction.path, config.targets))
        if (
            !transaction ||
            !config.enabled ||
            !supported ||
            (!manual && (config.trigger !== 'auto' || !matchesScope)) ||
            transaction.state === 'pending'
        ) {
            this.analysisResults.delete(id)
            this.analysisStarted.delete(id)
            this.analysisManual.delete(id)
            this.dirty.add(id)
            this.scheduleRows()
            return
        }
        try {
            const result = await analyzeTraffic(
                transaction,
                config.mode as AnalysisMode,
                config.endpoint,
                config.timeoutSeconds
            )
            if (this.analysisConfig().key === config.key) this.analysisResults.set(id, { result })
            this.analysisModes.set(id, config.key)
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (this.analysisConfig().key === config.key)
                this.analysisResults.set(id, { error: message })
            this.analysisModes.set(id, config.key)
            this.client.output.error(`AI analysis failed for ${transaction.url}: ${message}`)
        } finally {
            this.analysisStarted.delete(id)
            const current = this.analysisConfig()
            if (current.key !== config.key) {
                if (this.analysisResults.get(id)?.analyzing) this.analysisResults.delete(id)
                this.analysisModes.delete(id)
                this.analysisManual.delete(id)
            }
            const stillMatches =
                current.scope === 'all' ||
                (current.scope === 'targets' &&
                    isTargetRequest(transaction.host, transaction.path, current.targets)) ||
                this.analysisManual.has(id)
            if (!stillMatches) {
                this.analysisResults.delete(id)
                this.analysisModes.delete(id)
                this.analysisManual.delete(id)
            }
            if (this.client.transactions.has(id)) {
                this.dirty.add(id)
                this.scheduleRows()
            } else {
                this.analysisResults.delete(id)
                this.analysisModes.delete(id)
                this.analysisManual.delete(id)
            }
            if (
                this.client.transactions.has(id) &&
                current.enabled &&
                current.trigger === 'auto' &&
                (current.mode === 'metadata' || current.mode === 'full') &&
                !this.analysisManual.has(id)
            )
                this.enqueueAnalysis(transaction)
        }
    }

    private toTrafficRow(transaction: Transaction) {
        const row = toRow(transaction)
        const analysis = this.analysisResults.get(transaction.id)
        return {
            ...row,
            ...(analysis?.result ? { aiFindings: analysis.result.findings } : {}),
            ...(analysis?.analyzing ? { aiAnalyzing: true } : {}),
            ...(analysis?.error ? { aiError: analysis.error } : {})
        }
    }

    private postDetail() {
        const t = this.selected ? this.client.transactions.get(this.selected) : undefined
        if (t) this.post({ type: 'detail', transaction: t })
    }

    /** Coalesce transaction updates and removals into one batch of changed rows. */
    private scheduleRows() {
        if (this.rowsTimer) return
        this.rowsTimer = setTimeout(() => {
            this.rowsTimer = undefined
            const rows: HostMessage & { type: 'rows' } = { type: 'rows', rows: [], reset: false }
            for (const id of this.dirty) {
                const t = this.client.transactions.get(id)
                if (t) rows.rows.push(this.toTrafficRow(t))
                else {
                    this.analysisResults.delete(id)
                    this.analysisModes.delete(id)
                    this.analysisStarted.delete(id)
                    this.analysisQueued.delete(id)
                    this.analysisManual.delete(id)
                    rows.removed ??= []
                    rows.removed.push(id)
                }
            }
            this.dirty.clear()
            if (rows.rows.length || rows.removed?.length) this.post(rows)
        }, 150)
    }

    private post(message: HostMessage) {
        if (!this.panel) return
        if (!this.ready) {
            if (message.type !== 'rows' && message.type !== 'detail') this.queued.push(message)
            return
        }
        void this.panel.webview.postMessage(message)
    }

    private ensure(column: vscode.ViewColumn = vscode.ViewColumn.Active, reveal = false) {
        if (this.panel) {
            this.panel.reveal(column, !reveal)
            return
        }
        const panel = (this.panel = vscode.window.createWebviewPanel(
            'tapline.traffic.panel',
            'Tapline',
            { viewColumn: column, preserveFocus: true },
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')]
            }
        ))
        panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'activity.svg')
        panel.webview.html = this.html(panel.webview)
        panel.webview.onDidReceiveMessage((message: PanelMessage) => void this.receive(message))
        panel.onDidDispose(() => {
            clearTimeout(this.rowsTimer)
            this.rowsTimer = undefined
            this.dirty.clear()
            this.queued = []
            this.ready = false
            this.panel = undefined
        })
    }

    private async receive(message: PanelMessage) {
        try {
            switch (message.type) {
                case 'openSettings':
                    await vscode.commands.executeCommand('tapline.settings')
                    return
                case 'ready': {
                    this.ready = true
                    this.postAll()
                    this.postRules()
                    this.postNoise()
                    this.postTargets()
                    this.postSessions()
                    this.postFuzzFiles()
                    const queued = this.queued
                    this.queued = []
                    for (const message of queued) this.post(message)
                    return
                }
                case 'copy':
                    await vscode.env.clipboard.writeText(message.text)
                    void vscode.window.showInformationMessage(vscode.l10n.t('Copied'))
                    return
                case 'compareOriginal':
                case 'editNote':
                case 'toggleMark':
                case 'copyResponse':
                    return await this.actions[message.type](message.id)
                case 'compare':
                    return await this.actions.compare(message.ids)
                case 'copyCurl':
                    return this.actions.copyCurl(message.ids)
                case 'sendContext':
                    return this.actions.sendContext(message.ids)
                case 'replay': {
                    const replayed = await this.actions.replay(message.id)
                    this.focus(replayed.id)
                    return
                }
                case 'resendFrame': {
                    let error: string | undefined
                    try {
                        await this.client.call('resendFrame', {
                            transaction: message.id,
                            frame: message.frameId
                        })
                    } catch (caught) {
                        error = caught instanceof Error ? caught.message : String(caught)
                    }
                    this.post({
                        type: 'frameResent',
                        id: message.id,
                        frameId: message.frameId,
                        error
                    })
                    return
                }
                case 'compose': {
                    const sent = await this.actions.compose(message.request)
                    this.focus(sent.id)
                    return
                }
                case 'pickFuzzFiles': {
                    const picked = await vscode.window.showOpenDialog({
                        canSelectMany: true,
                        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
                        title: vscode.l10n.t('Choose wordlist files'),
                        filters: { Wordlists: ['txt', 'lst', 'csv', 'json'] }
                    })
                    if (!picked?.length) return
                    const lists = await Promise.all(picked.map((uri) => loadWordlist(uri.fsPath)))
                    for (const list of lists) this.fuzzLists.set(list.path, list)
                    this.postFuzzFiles()
                    return
                }
                case 'readFuzzList': {
                    let list = this.fuzzLists.get(message.path)
                    if (!list) {
                        const builtin = DEFAULT_WORDLISTS.find((l) => l.path === message.path)
                        list = builtin
                            ? {
                                  path: builtin.path,
                                  lines: builtin.words.length,
                                  words: builtin.words
                              }
                            : await loadWordlist(message.path)
                        this.fuzzLists.set(list.path, list)
                    }
                    this.post({ type: 'fuzzList', path: list.path, words: list.words })
                    return
                }
                case 'startFuzz': {
                    if (this.fuzzRun) throw new Error(vscode.l10n.t('Fuzzing is already running'))
                    const path = message.start.file
                    let list = this.fuzzLists.get(path)
                    if (!list) {
                        list = await loadWordlist(path)
                        this.fuzzLists.set(path, list)
                    }
                    const edited = message.start.words?.[path]
                    if (edited)
                        list = {
                            ...list,
                            words: edited.slice(0, MAX_LINES),
                            lines: Math.min(edited.length, MAX_LINES)
                        }
                    const run = startFuzz({
                        lists: [list],
                        targets: message.start.targets,
                        request: message.start.request,
                        delayMs: message.start.delayMs,
                        calibrate: message.start.calibrate,
                        send: (request) => this.actions.fuzz(request),
                        report: (status) => this.post({ type: 'fuzzStatus', ...status })
                    })
                    this.fuzzRun = run
                    void run.finished.finally(() => {
                        if (this.fuzzRun === run) this.fuzzRun = undefined
                    })
                    return
                }
                case 'stopFuzz':
                    this.fuzzRun?.stop()
                    return
                case 'importCurl': {
                    try {
                        const { warnings, ...draft } = await importCurl(
                            message.text,
                            readWorkspaceFile
                        )
                        this.post({ type: 'curl', draft, warnings })
                    } catch (error) {
                        this.post({
                            type: 'curl',
                            warnings: [],
                            error: error instanceof Error ? error.message : String(error)
                        })
                    }
                    return
                }
                case 'exportHar':
                    return this.actions.exportHar(message.ids)
                case 'saveTargets':
                    return preferences.update('targets', message.targets)
                case 'saveRules':
                    return this.actions.saveRules(message.rules)
                case 'saveSessions':
                    return this.actions.saveSessions(message.sessions)
                case 'matrix': {
                    const results: MatrixCell[] = []
                    for (const sessionId of message.spec.sessions) {
                        const session =
                            sessionId === undefined
                                ? undefined
                                : this.client.sessions().find((s) => s.id === sessionId)
                        for (const method of message.spec.methods) {
                            const request = { ...message.spec.request, method }
                            try {
                                const sent = await this.actions.composeWithSession(session, request)
                                results.push({
                                    session: sessionId,
                                    method,
                                    status: sent.status,
                                    duration: sent.duration,
                                    bodySize: sent.responseBytes,
                                    transactionId: sent.id
                                })
                            } catch (caught) {
                                results.push({
                                    session: sessionId,
                                    method,
                                    error: caught instanceof Error ? caught.message : String(caught)
                                })
                            }
                        }
                    }
                    this.post({ type: 'matrixResult', results })
                    return
                }
                case 'resume':
                    return this.actions.resume(message.id, message.edit)
                case 'abort':
                    return this.actions.abort(message.id)
                case 'search': {
                    const only = message.ids && new Set(message.ids)
                    this.post({
                        type: 'search',
                        query: message.query,
                        ids: searchTransactions(
                            this.client.transactions.values(),
                            message.query,
                            only
                        ),
                        ...(only ? { scanned: message.ids } : {})
                    })
                    return
                }
                case 'pickFile': {
                    const picked = await vscode.window.showOpenDialog({
                        canSelectMany: false,
                        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
                        title: vscode.l10n.t('Choose the file to serve')
                    })
                    if (picked?.[0])
                        this.post({
                            type: 'pickedFile',
                            ruleId: message.ruleId,
                            path: picked[0].fsPath
                        })
                    return
                }
                case 'openText':
                    return this.actions.openText(message.id)
                case 'openBody':
                    return this.actions.openBody(message.id, message.side)
                case 'select':
                    this.selected = message.id
                    this.postDetail()
                    return
                case 'delete':
                    return this.actions.delete(message.ids)
                case 'setColor':
                    return this.handleSetColor(message.ids, message.color)
                case 'clearColor':
                    return this.handleClearColor(message.ids)
                case 'oobCreate':
                    return this.handleOobCreate(message.server)
                case 'oobDelete':
                    return this.handleOobDelete(message.id)
                case 'oobSetMain':
                    return this.handleOobSetMain(message.id)
                case 'oobPoll':
                    return this.handleOobPoll(message.start)
            }
        } catch (error) {
            void vscode.window.showErrorMessage(
                vscode.l10n.t(
                    'Tapline: {0}',
                    error instanceof Error ? error.message : String(error)
                )
            )
        }
    }

    private html(webview: vscode.Webview) {
        const nonce = randomBytes(16).toString('hex')
        const asset = (name: string) =>
            webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', name))
        // `JSON.stringify` leaves `</script>` intact, which would end the block early.
        // Escaping `<` keeps any future translation inert inside an inline script.
        const strings = JSON.stringify(panelStrings()).replace(/</g, '\\u003c')
        return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('webview.css')}">
<title>Tapline</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}">window.__strings = ${strings};</script>
<script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`
    }

    dispose() {
        this.fuzzRun?.stop()
        clearTimeout(this.rowsTimer)
        this.panel?.dispose()
        for (const d of this.disposables) d.dispose()
    }

    /** Set highlight color on multiple transactions. */
    private handleSetColor(ids: string[], color: HighlightColor): void {
        for (const id of ids) {
            const transaction = this.client.transactions.get(id)
            if (transaction) {
                transaction.color = color
                this.dirty.add(id)
            }
        }
        this.scheduleRows()
    }

    /** Clear highlight color on multiple transactions. */
    private handleClearColor(ids: string[]): void {
        for (const id of ids) {
            const transaction = this.client.transactions.get(id)
            if (transaction && transaction.color) {
                transaction.color = undefined
                this.dirty.add(id)
            }
        }
        this.scheduleRows()
    }

    /** Create a new OOB endpoint via interactsh. */
    private async handleOobCreate(server?: string): Promise<void> {
        const baseUrl = (server ?? 'https://interactsh.com').replace(/\/$/, '')
        try {
            const res = await fetch(`${baseUrl}/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 'secret-key': '', 'public-key': '' })
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const data = (await res.json()) as {
                url?: string
                correlation_id?: string
                id?: string
                secret?: string
            }
            const endpoint: OOBEndpoint = {
                id: newEndpointId(),
                url: data.url ?? `oob-${Date.now()}.interactsh.com`,
                correlationId: data.correlation_id ?? data.id ?? '',
                secret: data.secret ?? '',
                server: baseUrl,
                main: this.oobEndpoints.length === 0,
                createdAt: Date.now()
            }
            this.oobEndpoints.push(endpoint)
            if (endpoint.main) this.oobMainId = endpoint.id
            this.post({ type: 'oobEndpoints', endpoints: this.oobEndpoints })
            if (!this.oobPolling) this.startOobPolling()
        } catch (error) {
            void vscode.window.showErrorMessage(
                vscode.l10n.t(
                    'Failed to create OOB endpoint: {0}',
                    error instanceof Error ? error.message : String(error)
                )
            )
        }
    }

    /** Delete an OOB endpoint. */
    private handleOobDelete(id: string): void {
        this.oobEndpoints = this.oobEndpoints.filter((e) => e.id !== id)
        this.oobInteractions = this.oobInteractions.filter((i) => i.endpointId !== id)
        if (this.oobMainId === id) {
            this.oobMainId = this.oobEndpoints[0]?.id
        }
        this.post({ type: 'oobEndpoints', endpoints: this.oobEndpoints })
        if (this.oobEndpoints.length === 0 && this.oobPolling) this.stopOobPolling()
    }

    /** Set an OOB endpoint as the main one. */
    private handleOobSetMain(id: string): void {
        this.oobEndpoints = this.oobEndpoints.map((e) => ({ ...e, main: e.id === id }))
        this.oobMainId = id
        this.post({ type: 'oobEndpoints', endpoints: this.oobEndpoints })
    }

    /** Start or stop polling for OOB interactions. */
    private handleOobPoll(start: boolean): void {
        if (start) this.startOobPolling()
        else this.stopOobPolling()
    }

    /** Start polling all endpoints for interactions. */
    private startOobPolling(): void {
        if (this.oobPolling) return
        this.oobPolling = true
        this.post({ type: 'oobPolling', running: true })
        this.pollOobEndpoints()
        this.oobPollTimer = setInterval(() => this.pollOobEndpoints(), 5000)
    }

    /** Stop polling for OOB interactions. */
    private stopOobPolling(): void {
        if (!this.oobPolling) return
        this.oobPolling = false
        if (this.oobPollTimer) clearInterval(this.oobPollTimer)
        this.oobPollTimer = undefined
        this.post({ type: 'oobPolling', running: false })
    }

    /** Poll all endpoints for new interactions. */
    private async pollOobEndpoints(): Promise<void> {
        for (const endpoint of this.oobEndpoints) {
            try {
                const url = `${endpoint.server}/poll?id=${endpoint.correlationId}&secret=${endpoint.secret}`
                const res = await fetch(url)
                if (!res.ok) continue
                const data = (await res.json()) as {
                    data?: OobInteractionPayload[]
                    interactions?: OobInteractionPayload[]
                }
                const interactions = data.data ?? data.interactions ?? []
                for (const interaction of interactions) {
                    const exists = this.oobInteractions.some((i) => i.id === interaction.id)
                    if (!exists) {
                        const oobInteraction: OOBInteraction = {
                            id: interaction.id ?? `int-${Date.now()}`,
                            endpointId: endpoint.id,
                            protocol: interaction.protocol ?? 'unknown',
                            raw: interaction.raw ?? JSON.stringify(interaction),
                            http: interaction.http
                                ? {
                                      method: interaction.http.method,
                                      path: interaction.http.path,
                                      headers: interaction.http.headers ?? {},
                                      body: interaction.http.body ?? ''
                                  }
                                : undefined,
                            timestamp: interaction.timestamp
                                ? new Date(interaction.timestamp).getTime()
                                : Date.now()
                        }
                        this.oobInteractions.push(oobInteraction)
                        this.post({ type: 'oobInteraction', interaction: oobInteraction })
                    }
                }
            } catch {
                // Ignore polling errors
            }
        }
    }
}

/** Localised strings handed to the webview; keys match `t()` calls in src/webview. */
function panelStrings(): Record<string, string> {
    return {
        compareOriginal: vscode.l10n.t('Compare with Original Request'),
        editNote: vscode.l10n.t('Edit Request Note'),
        note: vscode.l10n.t('Request Note'),
        mark: vscode.l10n.t('Mark Request'),
        unmark: vscode.l10n.t('Unmark Request'),
        copyResponse: vscode.l10n.t('Copy Response Body'),
        copyResponseBase64: vscode.l10n.t('Copy Response Body as Base64'),
        compare: vscode.l10n.t('Compare Requests'),
        overview: vscode.l10n.t('Overview'),
        raw: vscode.l10n.t('Raw'),
        params: vscode.l10n.t('Params'),
        noParams: vscode.l10n.t('No query or form parameters'),
        inspectorSplit: vscode.l10n.t('Request and response side by side'),
        inspectorTabs: vscode.l10n.t('One tab strip'),
        request: vscode.l10n.t('Request'),
        response: vscode.l10n.t('Response'),
        frames: vscode.l10n.t('Frames'),
        streamSearch: vscode.l10n.t('Search messages…'),
        streamClearSearch: vscode.l10n.t('Clear message search'),
        streamDirection: vscode.l10n.t('Message direction'),
        streamAll: vscode.l10n.t('Both directions'),
        streamSent: vscode.l10n.t('Sent'),
        streamReceived: vscode.l10n.t('Received'),
        streamCount: vscode.l10n.t('{0} / {1} messages'),
        streamPause: vscode.l10n.t('Pause display'),
        streamResume: vscode.l10n.t('Follow latest'),
        streamPaused: vscode.l10n.t('Display paused; capture continues.'),
        streamNew: vscode.l10n.t('{0} new messages retained'),
        streamNoMatches: vscode.l10n.t('No matching messages'),
        streamCopy: vscode.l10n.t('Copy message'),
        streamCopyBase64: vscode.l10n.t('Copy message as Base64'),
        streamResend: vscode.l10n.t('Resend on this WebSocket connection'),
        streamResent: vscode.l10n.t('Message resent'),
        streamClosed: vscode.l10n.t('WebSocket connection is closed'),
        streamReceiveOnly: vscode.l10n.t('Only outgoing messages can be resent'),
        streamTruncatedResend: vscode.l10n.t('Truncated messages cannot be resent'),
        streamTruncated: vscode.l10n.t('Payload truncated'),
        streamFramesTruncated: vscode.l10n.t(
            'Only the most recent 500 WebSocket messages are retained.'
        ),
        streamWaiting: vscode.l10n.t('Waiting for messages…'),
        streamEmpty: vscode.l10n.t('No messages were captured.'),
        streamSendTimeout: vscode.l10n.t('No resend confirmation received; delivery is unknown.'),
        events: vscode.l10n.t('SSE Events'),
        eventsWaiting: vscode.l10n.t('Waiting for events…'),
        eventsEmpty: vscode.l10n.t('No complete events were captured.'),
        eventsTruncated: vscode.l10n.t(
            'Only recent events within the capture limit are retained. Oversized events are omitted; all traffic is forwarded.'
        ),
        headers: vscode.l10n.t('Headers'),
        trailers: vscode.l10n.t('Trailers'),
        body: vscode.l10n.t('Body'),
        messages: vscode.l10n.t('Messages'),
        compressed: vscode.l10n.t('compressed'),
        grpcNoSchema: vscode.l10n.t(
            'Decoded by field number. Add the .proto files to the workspace (tapline.grpc.protoFiles) to see field names.'
        ),
        grpcUndecodable: vscode.l10n.t('Not a valid protobuf message'),
        pretty: vscode.l10n.t('Pretty'),
        expand: vscode.l10n.t('Expand'),
        collapse: vscode.l10n.t('Collapse'),
        expandAll: vscode.l10n.t('Expand All'),
        collapseAll: vscode.l10n.t('Collapse All'),
        jsonField: vscode.l10n.t('Field'),
        jsonValue: vscode.l10n.t('Value'),
        jsonObject: vscode.l10n.t('Object · {0} fields'),
        jsonArray: vscode.l10n.t('Array · {0} items'),
        text: vscode.l10n.t('Text'),
        hex: vscode.l10n.t('Hex'),
        query: vscode.l10n.t('Query String'),
        cookies: vscode.l10n.t('Cookies'),
        setCookies: 'Set-Cookie',
        form: vscode.l10n.t('Form'),
        copy: vscode.l10n.t('Copy'),
        copyUrl: vscode.l10n.t('Copy URL'),
        copyCurl: vscode.l10n.t('Copy as cURL'),
        replay: vscode.l10n.t('Replay'),
        delete: vscode.l10n.t('Delete'),
        openText: vscode.l10n.t('Open as Text'),
        openEditor: vscode.l10n.t('Open in Editor'),
        pending: vscode.l10n.t('Waiting for response…'),
        pendingShort: vscode.l10n.t('pending'),
        noBody: vscode.l10n.t('No body'),
        binary: vscode.l10n.t('Binary body ({0} bytes)'),
        truncated: vscode.l10n.t(
            'Body truncated to the retained limit; the full body was forwarded.'
        ),
        tunnel: vscode.l10n.t('TLS was not decrypted for this host (see tapline.ssl.hosts).'),
        undecrypted: vscode.l10n.t('Undecrypted'),
        gone: vscode.l10n.t('This request is no longer available.'),
        url: vscode.l10n.t('URL'),
        method: vscode.l10n.t('Method'),
        status: vscode.l10n.t('Status'),
        protocol: vscode.l10n.t('Protocol'),
        client: vscode.l10n.t('Client'),
        server: vscode.l10n.t('Server'),
        time: vscode.l10n.t('Time'),
        duration: vscode.l10n.t('Duration'),
        sizes: vscode.l10n.t('Size'),
        sent: vscode.l10n.t('sent'),
        received: vscode.l10n.t('received'),
        timing: vscode.l10n.t('Timing'),
        error: vscode.l10n.t('Error'),
        requests: vscode.l10n.t('Requests'),
        hostTitle: vscode.l10n.t('Host overview'),
        statusCodes: vscode.l10n.t('Status codes'),
        contentTypes: vscode.l10n.t('Content types'),
        protocols: vscode.l10n.t('Protocols'),
        durationSummary: vscode.l10n.t('Durations'),
        total: vscode.l10n.t('total'),
        average: vscode.l10n.t('average'),
        max: vscode.l10n.t('max'),
        totalReceived: vscode.l10n.t('Total received'),
        totalSent: vscode.l10n.t('Total sent'),
        replayOf: vscode.l10n.t('Replay of an earlier request'),
        showOriginal: vscode.l10n.t('Show original'),
        filterPlaceholder: vscode.l10n.t('Filter by URL, method or status…'),
        scopeTarget: vscode.l10n.t('Target'),
        aiFindings: vscode.l10n.t('AI security findings'),
        aiAnalysisRunning: vscode.l10n.t('AI traffic analysis is running'),
        aiAnalysisFailed: vscode.l10n.t('AI traffic analysis failed: {0}'),
        rowsCount: vscode.l10n.t('{0} of {1}'),
        selectRow: vscode.l10n.t('Select a request to see its details'),
        empty: vscode.l10n.t('No requests captured yet'),
        noMatch: vscode.l10n.t('No requests match the filter'),
        all: vscode.l10n.t('All'),
        errors: vscode.l10n.t('Errors'),
        quickJson: vscode.l10n.t('JSON'),
        quickJs: vscode.l10n.t('JS'),
        quickHtml: vscode.l10n.t('HTML'),
        quickWs: vscode.l10n.t('WS'),
        hideTunnels: vscode.l10n.t('Hide CONNECT tunnels'),
        clearFilters: vscode.l10n.t('Clear filters'),
        layoutStacked: vscode.l10n.t('Inspector below'),
        layoutSide: vscode.l10n.t('Inspector to the right'),
        'col.sequence': '#',
        'col.status': vscode.l10n.t('Code'),
        'col.method': vscode.l10n.t('Method'),
        'col.httpVersion': vscode.l10n.t('Protocol'),
        'col.url': vscode.l10n.t('URL'),
        'col.serverAddress': vscode.l10n.t('Server IP'),
        'col.timestamp': vscode.l10n.t('Start'),
        'col.duration': vscode.l10n.t('Duration'),
        'col.responseBytes': vscode.l10n.t('Size'),
        image: vscode.l10n.t('Image'),
        find: vscode.l10n.t('Find in body'),
        findPlaceholder: vscode.l10n.t('Find…'),
        previous: vscode.l10n.t('Previous match'),
        next: vscode.l10n.t('Next match'),
        close: vscode.l10n.t('Close'),
        jwtExpires: vscode.l10n.t('Expires'),
        jwtExpired: vscode.l10n.t('Expired'),
        jwtValid: vscode.l10n.t('Valid'),
        jwtNotYetValid: vscode.l10n.t('Not valid yet'),
        jwtIssuer: vscode.l10n.t('Issuer'),
        jwtSubject: vscode.l10n.t('Subject'),
        jwtAudience: vscode.l10n.t('Audience'),
        jwtIssued: vscode.l10n.t('Issued'),
        jwtNotBefore: vscode.l10n.t('Not before'),
        jwtHeader: vscode.l10n.t('Header'),
        jwtPayload: vscode.l10n.t('Payload'),
        jwtCopyToken: vscode.l10n.t('Copy token'),
        jwtCopyDecoded: vscode.l10n.t('Copy decoded JSON'),
        jwtUnverified: vscode.l10n.t('The signature is not verified.'),
        sentTo: vscode.l10n.t('Sent to'),
        rulesApplied: vscode.l10n.t('Rules'),
        localResponse: vscode.l10n.t('answered by Tapline'),
        editResend: vscode.l10n.t('Edit & Resend'),
        pausedRequest: vscode.l10n.t('Request paused at a breakpoint — edit it, then continue'),
        pausedResponse: vscode.l10n.t('Response paused at a breakpoint — edit it, then continue'),
        continue: vscode.l10n.t('Continue'),
        abort: vscode.l10n.t('Abort'),
        binaryNotEditable: vscode.l10n.t('binary body is forwarded unchanged'),
        composer: vscode.l10n.t('(Re)Play'),
        composeClear: vscode.l10n.t('Clear'),
        composeInvalidUrl: vscode.l10n.t('Enter an http:// or https:// URL'),
        send: vscode.l10n.t('Send'),
        name: vscode.l10n.t('Name'),
        value: vscode.l10n.t('Value'),
        remove: vscode.l10n.t('Remove'),
        bulkEdit: vscode.l10n.t('Bulk edit as text'),
        formFields: vscode.l10n.t('Form fields'),
        enableField: vscode.l10n.t('Enable field'),
        bodyFormat: vscode.l10n.t('Body format'),
        readingFile: vscode.l10n.t('Reading file…'),
        chooseBodyFile: vscode.l10n.t('Choose a body file'),
        bodyFieldType: vscode.l10n.t('Type'),
        addBodyField: vscode.l10n.t('Add field'),
        noRequestBody: vscode.l10n.t('This request has no body.'),
        key: vscode.l10n.t('Key'),
        description: vscode.l10n.t('Description'),
        bulkEditShort: vscode.l10n.t('Bulk Edit'),
        authorization: vscode.l10n.t('Authorization'),
        authType: vscode.l10n.t('Auth type'),
        noAuth: vscode.l10n.t('No auth'),
        customAuth: vscode.l10n.t('Custom authorization'),
        username: vscode.l10n.t('Username'),
        password: vscode.l10n.t('Password'),
        headerValue: vscode.l10n.t('Header value'),
        revealValue: vscode.l10n.t('Show value'),
        hideValue: vscode.l10n.t('Hide value'),
        authSends: vscode.l10n.t('Sends'),
        authSendsNothing: vscode.l10n.t('No Authorization header is sent.'),
        hasContent: vscode.l10n.t('Has content'),
        formatJson: vscode.l10n.t('Format JSON'),
        jsonInvalid: vscode.l10n.t('Invalid JSON'),
        paramsNeedUrl: vscode.l10n.t('Enter a valid URL to edit its query parameters'),
        importCurl: vscode.l10n.t('Import cURL…'),
        importCurlHint: vscode.l10n.t(
            'Paste a curl command — here, or straight into the URL field'
        ),
        import: vscode.l10n.t('Import'),
        cancel: vscode.l10n.t('Cancel'),
        importCurlPartial: vscode.l10n.t('Not imported:'),
        importCurlFailed: vscode.l10n.t('Could not parse the curl command:'),
        editResendNote: vscode.l10n.t(
            'Copied from a captured request; the reply is linked to the original for comparison'
        ),
        sendHint: vscode.l10n.t(
            'Cmd/Ctrl+Enter sends through the proxy; the reply appears in the table'
        ),
        suspiciousParams: vscode.l10n.t('Interesting parameters'),
        fuzzTargets: vscode.l10n.t('Fuzz targets'),
        fuzzLocation: vscode.l10n.t('Location'),
        fuzzElement: vscode.l10n.t('Element'),
        fuzzEnabled: vscode.l10n.t('Enabled'),
        fuzzMarkedValues: vscode.l10n.t('Marked values'),
        fuzzParams: vscode.l10n.t('Params'),
        fuzzHeaders: vscode.l10n.t('Headers'),
        fuzzBody: vscode.l10n.t('Body'),
        fuzzWholeBody: vscode.l10n.t('Whole body'),
        fuzzer: vscode.l10n.t('Fuzzer'),
        fuzz: vscode.l10n.t('Fuzz'),
        fuzzWordlists: vscode.l10n.t('Wordlists'),
        fuzzAddFiles: vscode.l10n.t('Add files…'),
        fuzzSuggest: vscode.l10n.t('Suggested insertions'),
        fuzzNoSuggestions: vscode.l10n.t('No unmarked values left for this wordlist'),
        fuzzNoFiles: vscode.l10n.t('No wordlists added yet'),
        fuzzLines: vscode.l10n.t('payloads'),
        fuzzPickList: vscode.l10n.t('Select a wordlist to view or edit its payloads'),
        fuzzLoadingList: vscode.l10n.t('Loading payloads…'),
        fuzzEditNote: vscode.l10n.t('Edits apply to this run only and are not saved to the file'),
        fuzzInsertion: vscode.l10n.t('Insertion points'),
        fuzzMarker: vscode.l10n.t('Marker'),
        setFuzz: vscode.l10n.t('Set Fuzz'),
        setFuzzHint: vscode.l10n.t(
            'Select URL, header or body text, then insert the $FUZZ$ marker'
        ),
        fuzzNoTargets: vscode.l10n.t('No fuzzable request values found'),
        fuzzStart: vscode.l10n.t('Start fuzzing'),
        fuzzStop: vscode.l10n.t('Stop'),
        fuzzProgress: vscode.l10n.t('{0} / {1} requests sent'),
        fuzzResults: vscode.l10n.t('Results'),
        fuzzNoResults: vscode.l10n.t('No payloads sent yet'),
        fuzzInvalidUrl: vscode.l10n.t('Enter an http:// or https:// URL'),
        fuzzMissing: vscode.l10n.t('Select a fuzz target and a wordlist'),
        fuzzDelay: vscode.l10n.t('Delay'),
        fuzzCalibrate: vscode.l10n.t('Auto-calibrate'),
        fuzzCalibrateHint: vscode.l10n.t(
            'Send a few random baseline requests first and mark replies with the same status and size as noise'
        ),
        fuzzNoise: vscode.l10n.t('baseline noise'),
        junkData: vscode.l10n.t('Junk data'),
        insertJunk: vscode.l10n.t('Insert junk'),
        insertJunkHint: vscode.l10n.t(
            'Append random padding to help bypass WAF request-size limits'
        ),
        transform: vscode.l10n.t('Transform'),
        transformHint: vscode.l10n.t('Encode, decode or transform the selected text'),
        base64Encode: vscode.l10n.t('Base64 encode'),
        base64Decode: vscode.l10n.t('Base64 decode'),
        hexEncode: vscode.l10n.t('Hex encode'),
        hexDecode: vscode.l10n.t('Hex decode'),
        jwtDecode: vscode.l10n.t('JWT decode'),
        jwtEncode: vscode.l10n.t('JWT encode'),
        urlEncode: vscode.l10n.t('URL encode'),
        urlDecode: vscode.l10n.t('URL decode'),
        chainTransforms: vscode.l10n.t('Chain transforms'),
        chainEmpty: vscode.l10n.t('Pick transforms in order'),
        applyChain: vscode.l10n.t('Apply chain'),
        stats: vscode.l10n.t('Statistics'),
        statsScope: vscode.l10n.t('{0} requests shown (filters apply)'),
        byHost: vscode.l10n.t('By host'),
        slowest: vscode.l10n.t('Slowest responses'),
        largest: vscode.l10n.t('Largest responses'),
        rules: vscode.l10n.t('Rules'),
        settings: vscode.l10n.t('Settings'),
        rulesHint: vscode.l10n.t('applied in order · saved to tapline.rules'),
        addRule: vscode.l10n.t('Add rule'),
        noRules: vscode.l10n.t(
            'No rules yet. Rules pause, rewrite, mock, redirect, block or slow down matching requests.'
        ),
        ruleName: vscode.l10n.t('Name (optional)'),
        enabled: vscode.l10n.t('Enabled'),
        moveUp: vscode.l10n.t('Move up'),
        moveDown: vscode.l10n.t('Move down'),
        urlPattern: vscode.l10n.t('URL pattern'),
        urlPatternHint: vscode.l10n.t(
            '* matches anything; without * the pattern is a prefix; empty matches every URL'
        ),
        methods: vscode.l10n.t('Methods'),
        methodsHint: vscode.l10n.t('comma-separated; empty matches all'),
        breakRequest: vscode.l10n.t('Pause requests'),
        breakResponse: vscode.l10n.t('Pause responses'),
        keepOriginal: vscode.l10n.t('keep original'),
        urlRegex: vscode.l10n.t('URL replace'),
        regexHint: vscode.l10n.t('regular expression → replacement'),
        headerEditHint: vscode.l10n.t('Name: value sets, Name: alone removes'),
        bodyReplace: vscode.l10n.t('replace matches in the body'),
        bodySet: vscode.l10n.t('set the whole body'),
        file: vscode.l10n.t('File'),
        fileHint: vscode.l10n.t(
            'relative to the workspace or absolute; leave empty to use the inline body'
        ),
        browse: vscode.l10n.t('Browse…'),
        inlineBody: vscode.l10n.t('Inline body'),
        contentTypeHint: vscode.l10n.t('guessed from the file or body when empty'),
        mapTo: vscode.l10n.t('Send to'),
        mapToHint: vscode.l10n.t(
            'origin, optionally with a path prefix; the request path and query are kept'
        ),
        latency: vscode.l10n.t('Latency (ms)'),
        bandwidth: vscode.l10n.t('Bandwidth (kbps)'),
        'kind.breakpoint': vscode.l10n.t('Breakpoint'),
        'kind.rewrite': vscode.l10n.t('Rewrite'),
        'kind.mapLocal': vscode.l10n.t('Map Local'),
        'kind.mapRemote': vscode.l10n.t('Map Remote'),
        'kind.block': vscode.l10n.t('Block'),
        'kind.throttle': vscode.l10n.t('Throttle'),
        'kind.fault': vscode.l10n.t('Fault'),
        'kindHelp.breakpoint': vscode.l10n.t(
            'Pause matching requests or responses so you can edit them before they continue.'
        ),
        'kindHelp.rewrite': vscode.l10n.t(
            'Change the method, URL, status, headers or body on the way through.'
        ),
        'kindHelp.mapLocal': vscode.l10n.t(
            'Answer with a file from disk or an inline body; the server is never contacted.'
        ),
        'kindHelp.mapRemote': vscode.l10n.t(
            'Send the request to another origin, e.g. a local server instead of production.'
        ),
        'kindHelp.block': vscode.l10n.t('Refuse the request with an error status.'),
        'kindHelp.throttle': vscode.l10n.t(
            'Add latency and cap bandwidth to simulate slow networks.'
        ),
        'kindHelp.fault': vscode.l10n.t(
            'Fail the request like a broken network: never answer, or drop the connection.'
        ),
        fault: vscode.l10n.t('Failure'),
        'fault.timeout': vscode.l10n.t('No answer, until the client gives up'),
        'fault.close': vscode.l10n.t('Close the connection without an answer'),
        matchMore: vscode.l10n.t('More conditions'),
        matchHeaders: vscode.l10n.t('Request headers'),
        matchQuery: vscode.l10n.t('Query parameters'),
        matchBody: vscode.l10n.t('Body contains'),
        matchHint: vscode.l10n.t('one per line; a name alone means present; * is a wildcard'),
        filterHelp: vscode.l10n.t('Filter syntax'),
        filterHelpText: vscode.l10n.t(
            'Words match the URL, method or status. Use key:value terms to narrow down; prefix - to negate. body:, header:, req: and res: search headers and bodies; param:ssrf finds requests with those parameter names.'
        ),
        selectedCount: vscode.l10n.t('{0} selected'),
        clearSelection: vscode.l10n.t('Clear selection'),
        exportHar: vscode.l10n.t('Export HAR'),
        sendContext: vscode.l10n.t('Send to MCP'),
        pausedCount: vscode.l10n.t('{0} paused'),
        showPaused: vscode.l10n.t('Show paused requests'),
        sessions: vscode.l10n.t('Sessions'),
        sessionsHint: vscode.l10n.t(
            'Named header sets (tokens, cookies) applied to matching requests'
        ),
        addSession: vscode.l10n.t('Add session'),
        noSessions: vscode.l10n.t('No sessions yet'),
        sessionName: vscode.l10n.t('Name'),
        sessionNamePlaceholder: vscode.l10n.t('e.g. user 1'),
        sessionHostPatterns: vscode.l10n.t('Host patterns'),
        sessionHostPatternsPlaceholder: vscode.l10n.t('api.example.com *.example.com !internal.*'),
        sessionHeaders: vscode.l10n.t('Headers'),
        noHeaders: vscode.l10n.t('none'),
        allHosts: vscode.l10n.t('all hosts'),
        save: vscode.l10n.t('Save'),
        matrix: vscode.l10n.t('Matrix'),
        matrixHint: vscode.l10n.t(
            'Replay one request across sessions and methods to compare responses'
        ),
        noSession: vscode.l10n.t('No session (unauthenticated)'),
        runMatrix: vscode.l10n.t('Run matrix'),
        running: vscode.l10n.t('Running…'),
        matrixRunning: vscode.l10n.t('Matrix running, results appear below'),
        requestUrl: vscode.l10n.t('Request URL')
    }
}
