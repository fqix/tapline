import { preferences } from '../preferences'
import * as vscode from 'vscode'
import { randomBytes } from 'node:crypto'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { importCurl } from '../../utils/curl'
import { loadWordlist, MAX_LINES, startFuzz, type FuzzRun, type Wordlist } from '../fuzzing'
import type { AgentClient } from '../client'
import { DEFAULT_WORDLISTS } from '../../shared/defaultWordlists'
import { bypassVariants } from '../../shared/bypass'
import {
    securityVariants,
    type SecurityModule,
    WAF_SUBMODULES,
    BYPASS403_SUBMODULES,
    COOKIE_SUBMODULES
} from '../../shared/security'
import { NOISE_GROUPS, noisePatternsPreferenceKey, noiseTokenKey } from '../../shared/noise'
import { isTargetRequest } from '../../shared/targets'
import type {
    BreakpointEdit,
    ComposeRequest,
    ProjectMeta,
    ProjectData,
    RequestInterceptor,
    ResponseInterceptor,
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
    type Pane,
    type PanelMessage
} from '../../webview/types/messages'
import { oob } from '../oob'
import { OVERRIDES_KEY } from './wordlistsPanel'
import { HighlightColor } from '../../shared/model'
import {
    createProject,
    deleteProject,
    getActiveProjectId,
    isValidProjectId,
    listProjects,
    loadProject,
    makeProjectId,
    projectsRoot,
    projectDir,
    readMeta,
    saveProject,
    setActiveProjectId,
    META_FILE
} from '../projects'
import { DEFAULT_HIDDEN_HEADERS, normalizeHiddenHeaders } from '../../shared/hiddenHeaders'

const MAX_PROJECT_NAME = 80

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
    copyResponse(id: string): Promise<void>
    compare(ids: string[]): Promise<void>
    copyCurl(ids: string[]): Promise<void>
    /** Group the selected requests as one ordered flow for MCP clients. */
    sendContext(ids: string[]): Promise<void>
    replay(id: string): Promise<Transaction>
    compose(request: ComposeRequest): Promise<Transaction>
    /** Fuzzed requests are sent without a progress notification per payload. */
    fuzz(request: ComposeRequest, options?: { signal?: AbortSignal }): Promise<Transaction>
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
    private fuzzLists = new Map<string, Wordlist>()
    private fuzzRun?: FuzzRun

    private async loadWordlists() {
        const custom = preferences.get<Array<{ path: string; words: string[] }>>('wordlists', [])
        // Built-in edits live in `wordlistOverrides` (global state) and win over defaults.
        const overrides =
            this.context.globalState?.get<Record<string, string[]>>(OVERRIDES_KEY) ?? {}
        const all = [...DEFAULT_WORDLISTS, ...custom]
        this.fuzzLists.clear()
        for (const list of all) {
            const words = overrides[list.path] ?? list.words
            this.fuzzLists.set(list.path, {
                path: list.path,
                lines: words.length,
                words
            })
        }
        if (this.panel) this.postFuzzFiles()
    }

    private saveWordlists(lists: Array<{ path: string; words: string[] }>) {
        const custom = lists.filter((l) => !l.path.startsWith('builtin/'))
        preferences.update('wordlists', custom)
    }
    /** Id of the project whose snapshot is loaded in memory, undefined when none. */
    private activeProjectId?: string
    /** The active project has unsaved changes in memory. */
    private dirtyProject = false
    /** Last capture-running state we posted to the webview, to avoid duplicate interceptors posts. */
    private lastRunning = false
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

    /** OOB endpoint owned by this window; the settings panel drives it too. */
    private readonly oobChanges = oob.onDidChange(() => this.postOob())

    constructor(
        private context: vscode.ExtensionContext,
        private client: AgentClient,
        private actions: PanelActions
    ) {
        this.loadWordlists()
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
                    if (this.activeProjectId && !this.dirtyProject) {
                        this.dirtyProject = true
                        void this.postProjects()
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
                } else if (event.type === 'interceptors') {
                    this.post({
                        type: 'interceptors',
                        active: event.active,
                        intercepting: event.intercepting,
                        running: this.client.running,
                        requestInterceptors: event.requestInterceptors,
                        responseInterceptors: event.responseInterceptors
                    })
                } else if (event.type === 'state') {
                    // Capture start/stop changes `running`; post it so the capture button
                    // stays in sync no matter how capture was started or stopped.
                    if (this.client.running !== this.lastRunning) {
                        this.lastRunning = this.client.running
                        void this.postInterceptors()
                    }
                    this.postAll()
                }
            }),
            preferences.onDidChange((change) => {
                if (change.affectsConfiguration('tapline.rules')) this.postRules()
                if (change.affectsConfiguration('tapline.filter')) this.postNoise()
                if (change.affectsConfiguration('tapline.hiddenHeaders')) this.postHiddenHeaders()
                if (change.affectsConfiguration('tapline.targets')) this.postTargets()
                if (change.affectsConfiguration('tapline.sessions')) this.postSessions()
                if (change.affectsConfiguration('tapline.wordlists')) this.loadWordlists()
                if (
                    change.affectsConfiguration('tapline.mcp.enabled') ||
                    change.affectsConfiguration('tapline.mcp.analysisTrigger') ||
                    change.affectsConfiguration('tapline.mcp.analysisMode') ||
                    change.affectsConfiguration('tapline.mcp.llmApiBaseUrl') ||
                    change.affectsConfiguration('tapline.mcp.analysisScope') ||
                    change.affectsConfiguration('tapline.targets')
                )
                    this.analyzeExisting()
            }),
            this.oobChanges
        )
    }

    /** Open the composer (optionally prefilled), the rules editor or the statistics. */
    showPane(pane: Pane, draft?: ComposeDraft, column = vscode.ViewColumn.Active) {
        this.ensure(column)
        this.post({ type: 'pane', pane, draft })
    }

    /** Open Fuzz with a captured request prefilled as the fuzz base. */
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
            delayMs: preferences.get<number>('securityTests.delayMs', 0),
            jitterMs: preferences.get<number>('securityTests.jitterMs', 0),
            maxConcurrent: preferences.get<number>('securityTests.maxConcurrent', 1),
            rps: preferences.get<number | null>('securityTests.rps', null),
            stopOnFailures: preferences.get<number | null>('securityTests.stopOnFailures', 10),
            timeoutMs: preferences.get<number>('securityTests.timeoutMs', 30000),
            send: (next, options) => this.actions.fuzz(next, options),
            report: (status) => this.post({ type: 'fuzzStatus', ...status })
        })
        this.fuzzRun = run
        void run.finished.finally(() => {
            if (this.fuzzRun === run) this.fuzzRun = undefined
        })
    }

    /** Run module-specific auth/security probes against a captured request. */
    runSecurityTest(request: ComposeRequest, module: SecurityModule) {
        if (this.fuzzRun) throw new Error(vscode.l10n.t('Fuzzing is already running'))
        let masterOn = true
        let enabledTests: Set<string> | undefined
        if (module === 'security::waf') {
            masterOn = preferences.get<boolean>('securityTests.waf', true)
            enabledTests = new Set(
                preferences.get<string[]>('securityTests.waf.enabledTests', WAF_SUBMODULES)
            )
        } else if (module === 'security::bypass403') {
            masterOn = preferences.get<boolean>('securityTests.bypass403', true)
            enabledTests = new Set(
                preferences.get<string[]>(
                    'securityTests.bypass403.enabledTests',
                    BYPASS403_SUBMODULES
                )
            )
        } else if (module === 'cookie') {
            masterOn = preferences.get<boolean>('cookies.enabled', true)
            enabledTests = new Set(
                preferences.get<string[]>('cookies.filter', [...COOKIE_SUBMODULES])
            )
        }
        if (!masterOn) {
            this.post({ type: 'fuzzStatus', running: false, done: 0, total: 0, reset: true })
            return
        }
        const run = startFuzz({
            lists: [],
            targets: [],
            request,
            variants: securityVariants(request, module, enabledTests),
            delayMs: preferences.get<number>('securityTests.delayMs', 0),
            jitterMs: preferences.get<number>('securityTests.jitterMs', 0),
            maxConcurrent: preferences.get<number>('securityTests.maxConcurrent', 1),
            rps: preferences.get<number | null>('securityTests.rps', null),
            stopOnFailures: preferences.get<number | null>('securityTests.stopOnFailures', 10),
            timeoutMs: preferences.get<number>('securityTests.timeoutMs', 30000),
            send: (next, options) => this.actions.fuzz(next, options),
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

    private async postInterceptors() {
        let active = false
        let intercepting = false
        const requests: (RequestInterceptor & { enabled: boolean })[] = []
        const responses: (ResponseInterceptor & { enabled: boolean })[] = []
        try {
            const result = await this.client.call('listInterceptors', {})
            active = result.active
            intercepting = result.intercepting
            requests.push(...result.requests)
            responses.push(...result.responses)
        } catch {
            // Ignore errors if the agent doesn't support interceptors yet
        }
        // `running` (capture start/stop) is reported here too, so the capture
        // button in the webview stays in sync even when no interceptor changed.
        this.post({
            type: 'interceptors',
            active,
            intercepting,
            running: this.client.running,
            requestInterceptors: requests,
            responseInterceptors: responses
        })
    }

    private postOob() {
        this.post({ type: 'oobState', oob: oob.state })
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

    /** Whether noisy headers are hidden in the render views, and which patterns. */
    private postHiddenHeaders() {
        const list = preferences.get<string>(
            'hiddenHeaders.list',
            DEFAULT_HIDDEN_HEADERS.join(', ')
        )
        this.post({
            type: 'uiHiddenHeaders',
            enabled: preferences.get<boolean>('hiddenHeaders.enabled', false),
            list: normalizeHiddenHeaders(list)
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

    private async postProjects() {
        try {
            const { projects, activeId } = await listProjects(this.context)
            this.post({
                type: 'projects',
                projects,
                activeId,
                dirty: this.activeProjectId !== undefined ? this.dirtyProject : false
            })
        } catch {
            // Storage not ready (e.g. under test without globalStorageUri); projects stay empty.
        }
    }

    async createProject(name: string) {
        const meta = await createProject(this.context, name, this.client)
        this.activeProjectId = meta.id
        this.dirtyProject = false
        await setActiveProjectId(this.context, meta.id)
        this.postProjectActive()
        await this.postProjects()
    }

    async loadProject(id: string) {
        if (this.activeProjectId && this.dirtyProject) {
            const confirmed = await vscode.window.showWarningMessage(
                vscode.l10n.t('The active project has unsaved changes. Load anyway?'),
                { modal: true },
                vscode.l10n.t('Load'),
                vscode.l10n.t('Cancel')
            )
            if (confirmed !== vscode.l10n.t('Load')) return
        }
        const { data } = await loadProject(this.context, this.client, id)
        this.activeProjectId = id
        this.dirtyProject = false
        await setActiveProjectId(this.context, id)
        this.postProjectActive()
        await this.postProjects()
        this.postTargets()
        this.postSessions()
        // Import the loaded requests into this window's table (they live in the local mirror
        // after loadProject; posting rows makes them visible and refreshes the table).
        this.post({ type: 'rows', rows: data.requests.map((t) => toRow(t)), reset: true })
        // Notify the traffic tree and stats view so hosts/sessions/stats refresh for the new project.
        this.client.notify()
    }

    async deleteProject(id: string) {
        await deleteProject(this.context, id)
        if (this.activeProjectId === id) {
            this.activeProjectId = undefined
            this.dirtyProject = false
            await setActiveProjectId(this.context, undefined)
            this.postProjectActive()
        }
        await this.postProjects()
    }

    async saveProject() {
        if (!this.activeProjectId) return
        try {
            await saveProject(this.context, this.client, this.activeProjectId)
            this.dirtyProject = false
            this.post({ type: 'projectSaved', id: this.activeProjectId })
            this.postProjects()
        } catch (error) {
            this.post({
                type: 'projectError',
                error: error instanceof Error ? error.message : String(error)
            })
        }
    }

    async renameProject(id: string, newName: string) {
        const root = projectsRoot(this.context)
        const dir = projectDir(root, id)
        const meta = await readMeta(root, id)
        if (!meta) throw new Error(vscode.l10n.t('Project not found'))
        meta.name = newName.trim() || id
        meta.updatedAt = Date.now()
        await writeFile(join(dir, META_FILE), JSON.stringify(meta, null, 2))
        await this.postProjects()
    }

    async renameSession(id: string, newName: string) {
        const sessions = this.client.sessions()
        const session = sessions.find((s) => s.id === id)
        if (!session) throw new Error(vscode.l10n.t('Session not found'))
        session.name = newName.trim() || session.name
        await this.client.setSessions(sessions)
        this.postSessions()
    }

    async deleteSession(id: string) {
        const confirmed = await vscode.window.showWarningMessage(
            vscode.l10n.t('Delete session "{0}"? This cannot be undone.', id),
            { modal: true },
            vscode.l10n.t('Delete'),
            vscode.l10n.t('Cancel')
        )
        if (confirmed !== vscode.l10n.t('Delete')) return
        const sessions = this.client.sessions().filter((s) => s.id !== id)
        await this.client.setSessions(sessions)
        this.postSessions()
    }

    private postProjectActive() {
        this.post({ type: 'projectActive', id: this.activeProjectId })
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

    /**
     * Focus one request and open the Auth Matrix pane for it, scoped to its host.
     */
    openAuthMatrix(id: string) {
        this.focus(id)
        this.post({ type: 'openAuthMatrix', id })
    }

    /** Focus one request and open the Authorizer pane for it (anonymous baseline always runs). */
    openAuthorizer(id: string) {
        this.focus(id)
        this.post({ type: 'openAuthorizer', id })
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
        this.postOob()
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

    /** One-time consent before captured traffic is sent to the LLM endpoint. */
    private analysisConsent: 'none' | 'allowed' | 'denied' = 'none'
    /** While a consent dialog is pending, every caller awaits this instead of opening another. */
    private analysisConsentPromise: Promise<void> | undefined = undefined

    /** Ask once; concurrent callers wait for the same answer instead of stacking modals. */
    private async askConsent(config: { endpoint: string }): Promise<void> {
        const confirmed = await vscode.window.showWarningMessage(
            vscode.l10n.t(
                'This will send captured request and response data, including headers and bodies, to {0}.',
                config.endpoint
            ),
            { modal: true },
            vscode.l10n.t('Allow'),
            vscode.l10n.t("Don't allow")
        )
        this.analysisConsent = confirmed === vscode.l10n.t('Allow') ? 'allowed' : 'denied'
    }

    private async enqueueAnalysis(transaction: Transaction, manual = false) {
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
        // Manual analysis can always re-ask after a refusal; auto analysis respects a denial.
        if (this.analysisConsent === 'denied') {
            if (!manual) return
            this.analysisConsent = 'none'
        }
        if (this.analysisConsent === 'none') {
            // Only one consent dialog at a time; concurrent callers await the same answer.
            const promise = (this.analysisConsentPromise ??= this.askConsent(config))
            try {
                await promise
            } finally {
                if (this.analysisConsentPromise === promise) this.analysisConsentPromise = undefined
            }
        }
        if (this.analysisConsent !== 'allowed') return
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
                    await vscode.commands.executeCommand('tapline.settings', message.draft)
                    return
                case 'ready': {
                    this.ready = true
                    this.postAll()
                    this.postRules()
                    this.postNoise()
                    this.postHiddenHeaders()
                    this.postTargets()
                    this.postSessions()
                    this.postInterceptors()
                    this.postFuzzFiles()
                    this.postProjects()
                    this.postProjectActive()
                    const queued = this.queued
                    this.queued = []
                    for (const message of queued) this.post(message)
                    return
                }
                case 'copy':
                    await vscode.env.clipboard.writeText(message.text)
                    void vscode.window.showInformationMessage(vscode.l10n.t('Copied'))
                    return
                case 'startCapture':
                    await this.client.start()
                    await this.postInterceptors()
                    return
                case 'stopCapture':
                    await this.client.stop()
                    await this.postInterceptors()
                    return
                case 'clearTraffic':
                    await this.client.clear()
                    return
                case 'openBrowser':
                    return vscode.commands.executeCommand('tapline.openBrowser')
                case 'uiRequest': {
                    let ok: boolean | string | undefined
                    switch (message.kind) {
                        case 'alert':
                            await vscode.window.showInformationMessage(message.prompt)
                            ok = true
                            break
                        case 'confirm':
                            ok =
                                (await vscode.window.showWarningMessage(
                                    message.prompt,
                                    { modal: true },
                                    vscode.l10n.t('OK'),
                                    vscode.l10n.t('Cancel')
                                )) === vscode.l10n.t('OK')
                            break
                        case 'prompt':
                            ok = await vscode.window.showInputBox({
                                prompt: message.prompt,
                                value: message.value ?? undefined
                            })
                            break
                    }
                    this.post({ type: 'uiResult', id: message.id, ok })
                    return
                }
                case 'compareOriginal':
                case 'editNote':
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
                    // Only dialog-picked lists (and built-ins) are cached here; never read a
                    // path the webview names, or it could pull any local file into the panel.
                    const list = this.fuzzLists.get(message.path)
                    if (!list) throw new Error(vscode.l10n.t('Unknown wordlist: {0}', message.path))
                    this.post({ type: 'fuzzList', path: list.path, words: list.words })
                    return
                }
                case 'startFuzz': {
                    if (this.fuzzRun) throw new Error(vscode.l10n.t('Fuzzing is already running'))
                    const lists: Wordlist[] = []
                    for (const set of message.start.files) {
                        let list = this.fuzzLists.get(set.path)
                        if (!list) {
                            // List picked from a file (not saved to preferences). Add it from the
                            // words sent with the start message so subsequent lookups succeed.
                            const words = message.start.words?.[set.path] ?? []
                            list = { path: set.path, lines: words.length, words }
                            this.fuzzLists.set(set.path, list)
                        }
                        const edited = message.start.words?.[set.path]
                        if (edited)
                            lists.push({
                                ...list,
                                words: edited.slice(0, MAX_LINES),
                                lines: Math.min(edited.length, MAX_LINES)
                            })
                        else lists.push(list)
                    }
                    const run = startFuzz({
                        lists,
                        targets: message.start.targets,
                        request: message.start.request,
                        mode: message.start.mode,
                        markerToSet: message.start.markerToSet,
                        delayMs: preferences.get<number>('securityTests.delayMs', 0),
                        jitterMs: preferences.get<number>('securityTests.jitterMs', 0),
                        maxConcurrent: preferences.get<number>('securityTests.maxConcurrent', 1),
                        rps: preferences.get<number | null>('securityTests.rps', null),
                        stopOnFailures: preferences.get<number | null>(
                            'securityTests.stopOnFailures',
                            10
                        ),
                        timeoutMs: preferences.get<number>('securityTests.timeoutMs', 30000),
                        calibrate: message.start.calibrate,
                        oobUrl: oob.url,
                        pathDepth: preferences.get<number>('securityTests.pathDepth', 1),
                        send: (request, options) => this.actions.fuzz(request, options),
                        report: (status) => this.post({ type: 'fuzzStatus', ...status }),
                        runNotice:
                            preferences.get<number>('securityTests.delayMs', 0) > 0
                                ? `Delaying ${preferences.get<number>(
                                      'securityTests.delayMs',
                                      0
                                  )} ms between requests (Settings → Security Tests)`
                                : undefined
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
                case 'projectsList':
                    this.postProjects()
                    return
                case 'projectCreate': {
                    try {
                        if (!message.name || message.name.trim().length > MAX_PROJECT_NAME)
                            throw new Error(vscode.l10n.t('Invalid project name'))
                        const meta = await createProject(this.context, message.name, this.client)
                        this.activeProjectId = meta.id
                        this.dirtyProject = false
                        await setActiveProjectId(this.context, meta.id)
                        this.postProjectActive()
                        this.postProjects()
                    } catch (error) {
                        this.post({
                            type: 'projectError',
                            error: error instanceof Error ? error.message : String(error)
                        })
                    }
                    return
                }
                case 'projectSave': {
                    if (!this.activeProjectId) return
                    try {
                        await saveProject(this.context, this.client, this.activeProjectId)
                        this.dirtyProject = false
                        this.post({ type: 'projectSaved', id: this.activeProjectId })
                        this.postProjects()
                    } catch (error) {
                        this.post({
                            type: 'projectError',
                            error: error instanceof Error ? error.message : String(error)
                        })
                    }
                    return
                }
                case 'projectLoad': {
                    if (!message.id || !isValidProjectId(message.id)) return
                    if (this.activeProjectId && this.dirtyProject) {
                        const confirmed = await vscode.window.showWarningMessage(
                            vscode.l10n.t('The active project has unsaved changes. Load anyway?'),
                            { modal: true },
                            vscode.l10n.t('Load'),
                            vscode.l10n.t('Cancel')
                        )
                        if (confirmed !== vscode.l10n.t('Load')) return
                    }
                    try {
                        await loadProject(this.context, this.client, message.id)
                        this.activeProjectId = message.id
                        this.dirtyProject = false
                        await setActiveProjectId(this.context, message.id)
                        this.postProjectActive()
                        this.postProjects()
                        this.postTargets()
                        this.postSessions()
                    } catch (error) {
                        this.post({
                            type: 'projectError',
                            error: error instanceof Error ? error.message : String(error)
                        })
                    }
                    return
                }
                case 'projectDelete': {
                    if (!message.id || !isValidProjectId(message.id)) return
                    const confirmed = await vscode.window.showWarningMessage(
                        vscode.l10n.t('Delete project "{0}"? This cannot be undone.', message.id),
                        { modal: true },
                        vscode.l10n.t('Delete'),
                        vscode.l10n.t('Cancel')
                    )
                    if (confirmed !== vscode.l10n.t('Delete')) return
                    try {
                        await deleteProject(this.context, message.id)
                        if (this.activeProjectId === message.id) {
                            this.activeProjectId = undefined
                            this.dirtyProject = false
                            await setActiveProjectId(this.context, undefined)
                            this.postProjectActive()
                        }
                        this.postProjects()
                    } catch (error) {
                        this.post({
                            type: 'projectError',
                            error: error instanceof Error ? error.message : String(error)
                        })
                    }
                    return
                }
                case 'uiHiddenHeadersGet':
                    this.postHiddenHeaders()
                    return
                case 'uiHiddenHeadersSetEnabled':
                    if (typeof message.enabled !== 'boolean') return
                    await preferences.update('hiddenHeaders.enabled', message.enabled)
                    this.postHiddenHeaders()
                    return
                case 'uiHiddenHeadersSetList':
                    if (typeof message.list !== 'string') return
                    await preferences.update(
                        'hiddenHeaders.list',
                        normalizeHiddenHeaders(message.list)
                    )
                    this.postHiddenHeaders()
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
                    const base = message.spec.request
                    // The original response body, for the per-clone body comparison.
                    const original = base.replayOf
                        ? this.client.transactions.get(base.replayOf)
                        : undefined
                    const originalBody = original?.responseBody
                    // A session is never sent twice in one run; each (session, method)
                    // clone runs in parallel with the others.
                    const sessionIds = [...new Set(message.spec.sessions)]
                    const methodList = [...new Set(message.spec.methods)]
                    const jobs: Promise<MatrixCell>[] = []
                    for (const sessionId of sessionIds) {
                        const session =
                            sessionId === undefined
                                ? undefined
                                : this.client.sessions().find((s) => s.id === sessionId)
                        if (sessionId !== undefined && !session) {
                            for (const method of methodList)
                                jobs.push(
                                    Promise.resolve({
                                        session: sessionId,
                                        method,
                                        error: vscode.l10n.t('Unknown session')
                                    } satisfies MatrixCell)
                                )
                            continue
                        }
                        for (const method of methodList) {
                            jobs.push(
                                (async () => {
                                    try {
                                        const sent = await this.actions.composeWithSession(
                                            session,
                                            { ...base, method }
                                        )
                                        return {
                                            session: sessionId,
                                            method,
                                            status: sent.status,
                                            duration: sent.duration,
                                            bodySize: sent.responseBytes,
                                            transactionId: sent.id,
                                            bodySame:
                                                original !== undefined
                                                    ? sent.responseBody === originalBody
                                                    : undefined
                                        } satisfies MatrixCell
                                    } catch (caught) {
                                        return {
                                            session: sessionId,
                                            method,
                                            error:
                                                caught instanceof Error
                                                    ? caught.message
                                                    : String(caught)
                                        } satisfies MatrixCell
                                    }
                                })()
                            )
                        }
                    }
                    this.post({ type: 'matrixResult', results: await Promise.all(jobs) })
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
                case 'listInterceptors': {
                    const result = await this.client.call('listInterceptors', {})
                    this.post({
                        type: 'interceptors',
                        active: result.active,
                        intercepting: result.intercepting,
                        running: this.client.running,
                        requestInterceptors: result.requests,
                        responseInterceptors: result.responses
                    })
                    return
                }
                case 'addRequestInterceptor': {
                    const result = await this.client.call('addRequestInterceptor', {
                        interceptor: message.interceptor
                    })
                    this.postInterceptors()
                    return
                }
                case 'addResponseInterceptor': {
                    const result = await this.client.call('addResponseInterceptor', {
                        interceptor: message.interceptor
                    })
                    this.postInterceptors()
                    return
                }
                case 'removeRequestInterceptor': {
                    await this.client.call('removeRequestInterceptor', { id: message.id })
                    this.postInterceptors()
                    return
                }
                case 'removeResponseInterceptor': {
                    await this.client.call('removeResponseInterceptor', { id: message.id })
                    this.postInterceptors()
                    return
                }
                case 'setInterceptorsActive': {
                    await this.client.call('setInterceptorsActive', { active: message.active })
                    this.postInterceptors()
                    return
                }
                case 'setIntercepting': {
                    await this.client.setIntercepting(message.active)
                    this.postInterceptors()
                    return
                }
                case 'oobStart':
                    return oob.start()
                case 'oobStop':
                    oob.stop()
                    return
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
    private async handleSetColor(ids: string[], color: HighlightColor): Promise<void> {
        await Promise.all(ids.map((id) => this.client.call('annotate', { transaction: id, color })))
    }

    /** Clear highlight color on multiple transactions. */
    private async handleClearColor(ids: string[]): Promise<void> {
        await Promise.all(
            ids.map((id) => this.client.call('annotate', { transaction: id, color: null }))
        )
    }
}

/** Localised strings handed to the webview; keys match `t()` calls in src/webview. */
function panelStrings(): Record<string, string> {
    return {
        compareOriginal: vscode.l10n.t('Compare with Original Request'),
        editNote: vscode.l10n.t('Edit Request Note'),
        note: vscode.l10n.t('Request Note'),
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
        codes: vscode.l10n.t('Codes'),
        state: vscode.l10n.t('State'),
        categoryTarget: vscode.l10n.t('Target'),
        categoryState: vscode.l10n.t('State'),
        categoryCodes: vscode.l10n.t('Codes'),
        categoryColor: vscode.l10n.t('Color'),
        categoryParams: vscode.l10n.t('Params'),
        categoryInteresting: vscode.l10n.t('Interesting'),
        categoryType: vscode.l10n.t('Type'),
        categoryVuln: vscode.l10n.t('Vuln'),
        vulnSql: vscode.l10n.t('SQLi'),
        vulnSsrf: vscode.l10n.t('SSRF'),
        vulnXss: vscode.l10n.t('XSS'),
        vulnLfi: vscode.l10n.t('LFI'),
        vulnRce: vscode.l10n.t('RCE'),
        vulnXxe: vscode.l10n.t('XXE'),
        vulnSsti: vscode.l10n.t('SSTI'),
        vulnFileupload: vscode.l10n.t('File upload'),
        vulnJwt: vscode.l10n.t('JWT'),
        vulnGraphql: vscode.l10n.t('GraphQL'),
        vulnAccesscontrol: vscode.l10n.t('Access control'),
        vulnPrototypepollution: vscode.l10n.t('Prototype pollution'),
        vulnOpenredirect: vscode.l10n.t('Open redirect'),
        vulnIdor: vscode.l10n.t('IDOR'),
        success: vscode.l10n.t('Success'),
        format: vscode.l10n.t('Format'),
        color: vscode.l10n.t('Color'),
        colorRed: vscode.l10n.t('Red'),
        colorOrange: vscode.l10n.t('Orange'),
        colorYellow: vscode.l10n.t('Yellow'),
        colorGreen: vscode.l10n.t('Green'),
        colorBlue: vscode.l10n.t('Blue'),
        colorPurple: vscode.l10n.t('Purple'),
        paramsContains: vscode.l10n.t('Has params'),
        paramsNotContains: vscode.l10n.t('No params'),
        interesting: vscode.l10n.t('Interesting'),
        type: vscode.l10n.t('Type'),
        critical: vscode.l10n.t('Critical'),
        high: vscode.l10n.t('High'),
        medium: vscode.l10n.t('Medium'),
        low: vscode.l10n.t('Low'),
        info: vscode.l10n.t('Info'),
        quickJson: vscode.l10n.t('JSON'),
        quickJs: vscode.l10n.t('JS'),
        quickHtml: vscode.l10n.t('HTML'),
        quickWs: vscode.l10n.t('WS'),
        hideTunnels: vscode.l10n.t('Hide CONNECT tunnels'),
        hiddenHeadersToggle: vscode.l10n.t('Hide noisy headers (visualization only)'),
        hiddenHeadersToggleActive: vscode.l10n.t('Show hidden headers'),
        hiddenHeadersNotice: vscode.l10n.t('{0} headers hidden'),
        hiddenHeadersShowAll: vscode.l10n.t('Show all headers'),
        hiddenHeadersHideAll: vscode.l10n.t('Hide all headers'),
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
        composer: vscode.l10n.t('Fuzz'),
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
        fuzzMarker: vscode.l10n.t('Marker {0}'),
        fuzzDeleteSet: vscode.l10n.t('Delete set'),
        fuzzInsertTarget: vscode.l10n.t('Insert {0}'),
        setFuzz: vscode.l10n.t('Set Fuzz'),
        setFuzzHint: vscode.l10n.t(
            'Select URL, header or body text, then insert the $FUZZ$ marker'
        ),
        fuzzNoTargets: vscode.l10n.t('No fuzzable request values found'),
        fuzzSetAdded: vscode.l10n.t('Set added'),
        fuzzFilesAdded: vscode.l10n.t('{0} wordlist(s) added'),
        fuzzStarted: vscode.l10n.t('Fuzzing started'),
        fuzzSelectHint: vscode.l10n.t(
            'Select URL, header or body text in the request editor above, then insert the $FUZZ$ marker.'
        ),
        fuzzStart: vscode.l10n.t('Start fuzzing'),
        interceptActive: vscode.l10n.t('Intercepting requests and responses; click to stop'),
        interceptInactive: vscode.l10n.t('Intercept requests and responses; click to start'),
        startCapture: vscode.l10n.t('Start capture'),
        stopCapture: vscode.l10n.t('Stop capture'),
        clearTraffic: vscode.l10n.t('Clear traffic'),
        openBrowser: vscode.l10n.t('Open Browser'),
        moreActions: vscode.l10n.t('More actions'),
        fuzzStop: vscode.l10n.t('Stop'),
        fuzzProgress: vscode.l10n.t('{0} / {1} requests sent'),
        fuzzResults: vscode.l10n.t('Results'),
        fuzzNoResults: vscode.l10n.t('No payloads sent yet'),
        fuzzColumnNo: vscode.l10n.t('#'),
        fuzzColumnPayload: vscode.l10n.t('Payload'),
        fuzzColumnStatus: vscode.l10n.t('Status'),
        fuzzColumnError: vscode.l10n.t('Error'),
        fuzzFilterStatus: vscode.l10n.t('Filter by status'),
        fuzzFilterAll: vscode.l10n.t('All'),
        fuzzInvalidUrl: vscode.l10n.t('Enter an http:// or https:// URL'),
        fuzzMissing: vscode.l10n.t('Select a fuzz target and a wordlist'),
        fuzzDelay: vscode.l10n.t('Delay'),
        fuzzCalibrate: vscode.l10n.t('Auto-calibrate'),
        fuzzCalibrateHint: vscode.l10n.t(
            'Send a few random baseline requests first and mark replies with the same status and size as noise'
        ),
        fuzzMode: vscode.l10n.t('Attack mode'),
        fuzzModeHint: vscode.l10n.t(
            'Sniper fuzzes each marker position one at a time. Battering ram sends the same payload in all markers. Pitchfork steps N sets in parallel (shortest set wins). Cluster bomb sends the cartesian product of the sets.'
        ),
        fuzzModeSniper: vscode.l10n.t('Sniper'),
        fuzzModeBatteringRam: vscode.l10n.t('Battering ram'),
        fuzzModePitchfork: vscode.l10n.t('Pitchfork'),
        fuzzModeClusterBomb: vscode.l10n.t('Cluster bomb'),
        fuzzAddSet: vscode.l10n.t('Add set'),
        fuzzNoSets: vscode.l10n.t('No payload sets chosen yet'),
        fuzzMappingHint: vscode.l10n.t('Map each $FUZZ$ marker to a payload set'),
        fuzzMappingDefault: vscode.l10n.t('default (set order)'),
        fuzzSet: vscode.l10n.t('Set {0}'),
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
        session: vscode.l10n.t('Session'),
        privilegeHigh: vscode.l10n.t('High privilege'),
        privilegeLow: vscode.l10n.t('Low privilege'),
        privilegeNone: vscode.l10n.t('No session'),
        highlight: vscode.l10n.t('Highlight'),
        clearHighlight: vscode.l10n.t('Clear highlight'),
        show: vscode.l10n.t('Show'),
        hide: vscode.l10n.t('Hide'),
        oob: vscode.l10n.t('Out-of-Band (OOB)'),
        oobHint: vscode.l10n.t('Detect blind SSRF and XXE via interactsh callbacks'),
        oobStartPolling: vscode.l10n.t('Start OOB'),
        oobStopPolling: vscode.l10n.t('Stop OOB'),
        oobEndpoint: vscode.l10n.t('Endpoint'),
        oobReady: vscode.l10n.t('Ready'),
        oobStoppedHint: vscode.l10n.t('OOB is stopped. Start it here or in Settings.'),
        oobPlaceholderHint: vscode.l10n.t(
            'Fuzz payloads replace {{OUT-OF-BAND}} with this hostname.'
        ),
        oobInteractions: vscode.l10n.t('Interactions'),
        oobEmpty: vscode.l10n.t(
            'No callbacks yet. Start OOB and use {{OUT-OF-BAND}} in a payload.'
        ),
        matrix: vscode.l10n.t('Matrix'),
        authMatrix: vscode.l10n.t('Auth Matrix'),
        authMatrixHint: vscode.l10n.t(
            'Resend this request with each selected session and compare the responses'
        ),
        authMatrixNeedSessions: vscode.l10n.t('Select at least two sessions for this host'),
        authMatrixNoSessions: vscode.l10n.t(
            'Fewer than two sessions match this host. Define at least two sessions for it in Settings.'
        ),
        matrixHint: vscode.l10n.t(
            'Replay one request across sessions and methods to compare responses'
        ),
        authorizer: vscode.l10n.t('Authorizer'),
        authorizerHint: vscode.l10n.t(
            'Replay this request anonymously and with each selected session, then compare the responses'
        ),
        authorizerNeedSession: vscode.l10n.t('Select at least one session'),
        authorizerNoSessions: vscode.l10n.t(
            'No sessions belong to this subdomain. Define at least one session for it in Settings.'
        ),
        anonymous: vscode.l10n.t('Anonymous'),
        matchesAnonymous: vscode.l10n.t('Matches anonymous'),
        identicalResponse: vscode.l10n.t('Identical to another session'),
        noSession: vscode.l10n.t('No session (unauthenticated)'),
        runMatrix: vscode.l10n.t('Run matrix'),
        running: vscode.l10n.t('Running…'),
        matrixRunning: vscode.l10n.t('Matrix running, results appear below'),
        requestUrl: vscode.l10n.t('Request URL'),
        statusCode: vscode.l10n.t('Status Code'),
        responseSize: vscode.l10n.t('Response Size'),
        responseTime: vscode.l10n.t('Response Time'),
        bodyMatch: vscode.l10n.t('Body match'),
        bodySame: vscode.l10n.t('identical'),
        bodyDifferent: vscode.l10n.t('different'),
        projectToggle: vscode.l10n.t('Projects'),
        projectTitle: vscode.l10n.t('Projects'),
        projectActive: vscode.l10n.t('Active'),
        projectDirty: vscode.l10n.t('unsaved changes'),
        projectNewName: vscode.l10n.t('Project name'),
        projectNew: vscode.l10n.t('New project'),
        projectSave: vscode.l10n.t('Save'),
        projectNone: vscode.l10n.t(
            'No projects yet. Create one to snapshot targets, hosts, sessions and captured requests.'
        ),
        projectLoad: vscode.l10n.t('Load'),
        projectDelete: vscode.l10n.t('Delete'),
        target: vscode.l10n.t('Target'),
        targets: vscode.l10n.t('Targets'),
        scope: vscode.l10n.t('Scope')
    }
}
