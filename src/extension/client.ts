import { preferences, validatePreference } from './preferences'
import { preferenceSchema } from '../shared/preferences'
import * as vscode from 'vscode'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, statSync } from 'node:fs'
import net from 'node:net'
import { isAbsolute, join } from 'node:path'
import { pipePath } from '../agent/paths'
import type { Message, Request, Responses } from '../agent/protocol'
import {
    applyRuleChange,
    applySessionAuth,
    dedupeSessions,
    defaultSettings,
    type AgentState,
    type BreakpointEdit,
    type ComposeRequest,
    type Event,
    type RequestInterceptor,
    type ResponseInterceptor,
    type Rule,
    type Session,
    type SessionEntry,
    type SecurityTests,
    type Settings,
    type Transaction,
    nextSessionEntry,
    sessionForHost
} from '../shared/model'

type Method = Request['method']
type Args<M extends Method> = Omit<Extract<Request, { method: M }>, 'method'>

/** Release versions take precedence over file timestamps, which vary by installation. */
export function needsAgentUpgrade(version: string | undefined, state: AgentState, build?: number) {
    const local = version?.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/)
    if (!local) return false
    if (!state.agentVersion) return build !== undefined && state.build !== build
    const remote = state.agentVersion.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/)
    if (!remote) return false
    for (let i = 1; i <= 3; i++) {
        const difference = Number(local[i]) - Number(remote[i])
        if (difference) return difference > 0
    }
    return false
}

/** Bundled core for this platform, or the repository build output in development. */
export function corePath(context: vscode.ExtensionContext) {
    const binary = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box'
    const packaged = join(context.extensionPath, 'core', binary)
    if (existsSync(packaged)) return packaged
    return join(context.extensionPath, 'core', `${process.platform}-${process.arch}`, binary)
}

/**
 * Client for the shared capture agent. Keeps a local mirror of the traffic so the
 * tree view and documents read synchronously; the agent is the source of truth.
 */
export class AgentClient implements vscode.Disposable {
    readonly output: vscode.LogOutputChannel
    readonly transactions = new Map<string, Transaction>()
    state: AgentState = {
        running: false,
        recording: true,
        port: 0,
        certificatePath: '',
        truststorePath: '',
        clients: 0,
        pid: 0,
        interceptorsActive: false,
        intercepting: false,
        requestInterceptors: [],
        responseInterceptors: []
    }
    /** Every window is its own capture session on the shared agent. */
    private readonly session = vscode.env.sessionId || randomUUID()
    private socket?: net.Socket
    private ready?: Promise<void>
    private sequence = 0
    private pending = new Map<
        number,
        { resolve: (v: unknown) => void; reject: (e: Error) => void }
    >()
    private readonly events = new vscode.EventEmitter<Event>()
    readonly onEvent = this.events.event
    private disposed = false
    /** Rule changes from the agent are stored one at a time, each over the last result. */
    private ruleSaves: Promise<unknown> = Promise.resolve()
    private upgrading = false
    private retiringSocket?: net.Socket
    /** Absolute .proto paths found in the workspace; pushed to the agent with the settings. */
    protoFiles: string[] = []
    /** Session definitions from `tapline.sessions`. */
    private sessionsCache: Session[] | undefined = []
    /** transaction id → session id, persisted across reloads. */
    private sessionAssignments = new Map<string, string>()
    private readonly sessionAssignmentsKey = 'tapline.sessionAssignments'
    /** Requests sent to Sessions (`Sessions → host → #n`), persisted across reloads. */
    private sessionEntriesCache: SessionEntry[] = []
    private readonly sessionEntriesKey = 'tapline.sessionEntries'

    constructor(private context: vscode.ExtensionContext) {
        this.output = vscode.window.createOutputChannel('Tapline', { log: true })
        const stored = this.context.globalState.get<Record<string, string>>(
            this.sessionAssignmentsKey
        )
        if (stored)
            for (const [id, session] of Object.entries(stored))
                this.sessionAssignments.set(id, session)
        this.sessionEntriesCache =
            this.context.globalState.get<SessionEntry[]>(this.sessionEntriesKey) ?? []
        context.subscriptions.push(
            preferences.onDidChange((change) => {
                if (change.affectsConfiguration('tapline') && this.socket)
                    void this.call('settings', { settings: this.settings() }).catch((error) =>
                        this.output.error(String(error))
                    )
                if (change.affectsConfiguration('tapline.sessions')) this.sessionsCache = undefined
                if (change.affectsConfiguration('tapline') && this.socket) void this.pushRateLimit()
            })
        )
    }

    /** Resend the settings, e.g. after the .proto file set changed. */
    pushSettings() {
        if (!this.socket) return Promise.resolve()
        return this.call('settings', { settings: this.settings() }).then(
            () => undefined,
            (error) => this.output.error(String(error))
        )
    }

    /** Push rate-limit / safety controls to the agent (Go motor confirms). */
    pushRateLimit() {
        if (!this.socket) return Promise.resolve()
        return this.call('rateLimit.update', { securityTests: this.securityTests() }).then(
            () => undefined,
            (error) => this.output.error(String(error))
        )
    }

    private settings(): Settings {
        const config = preferences
        return {
            port: config.get<number>('port', defaultSettings.port),
            sslHosts: config.get<string[]>('ssl.hosts', defaultSettings.sslHosts),
            sslNoHosts: config.get<string[]>('ssl.noHosts', defaultSettings.sslNoHosts),
            insecureUpstream: config.get<boolean>(
                'ssl.insecureUpstream',
                defaultSettings.insecureUpstream
            ),
            maxEntries: config.get<number>('maxEntries', defaultSettings.maxEntries),
            maxBodyBytes:
                config.get<number>('maxBodyKiB', defaultSettings.maxBodyBytes / 1024) * 1024,
            maxDecodedBodyBytes:
                config.get<number>(
                    'maxDecodedBodyKiB',
                    defaultSettings.maxDecodedBodyBytes / 1024
                ) * 1024,
            mcpPort: config.get<boolean>('mcp.enabled', true)
                ? config.get<number>('mcp.port', defaultSettings.mcpPort)
                : 0,
            mcpAnalysisRequestLimit: config.get<number>(
                'mcp.analysisRequestLimit',
                defaultSettings.mcpAnalysisRequestLimit
            ),
            mcpRuleChanges: config.get<boolean>(
                'mcp.allowRuleChanges',
                defaultSettings.mcpRuleChanges
            ),
            protoFiles: this.protoFiles,
            rules: this.rules(true),
            securityTests: this.securityTests()
        }
    }

    /** Normalized security-tests rate-limiting and safety settings (global preference). */
    securityTests(): SecurityTests {
        const config = preferences
        const d = defaultSettings.securityTests
        return {
            delayMs: config.get<number>('securityTests.delayMs', d.delayMs),
            jitterMs: config.get<number>('securityTests.jitterMs', d.jitterMs),
            maxConcurrent: config.get<number>('securityTests.maxConcurrent', d.maxConcurrent),
            rps: config.get<number | null>('securityTests.rps', d.rps),
            stopOnFailures: config.get<number | null>(
                'securityTests.stopOnFailures',
                d.stopOnFailures
            ),
            timeoutMs: config.get<number>('securityTests.timeoutMs', d.timeoutMs)
        }
    }

    /**
     * settings.securityTests.get / set contract: read normalized state, or validate and
     * persist a partial patch. Returns the normalized state. Throws on invalid input so
     * callers can report inline errors without closing the panel.
     */
    async getSecurityTests(): Promise<SecurityTests> {
        return this.securityTests()
    }
    async setSecurityTests(patch: Partial<SecurityTests>): Promise<SecurityTests> {
        const next = { ...this.securityTests(), ...patch }
        const writes = new Map<string, unknown>([
            ['securityTests.delayMs', next.delayMs],
            ['securityTests.jitterMs', next.jitterMs],
            ['securityTests.maxConcurrent', next.maxConcurrent],
            ['securityTests.rps', next.rps],
            ['securityTests.stopOnFailures', next.stopOnFailures],
            ['securityTests.timeoutMs', next.timeoutMs]
        ])
        for (const [key, value] of writes) {
            const schema = preferenceSchema[key]
            if (!schema || !validatePreference(value, schema))
                throw new Error(`Invalid setting: ${key}`)
        }
        await preferences.update('securityTests.delayMs', next.delayMs)
        await preferences.update('securityTests.jitterMs', next.jitterMs)
        await preferences.update('securityTests.maxConcurrent', next.maxConcurrent)
        await preferences.update('securityTests.rps', next.rps)
        await preferences.update('securityTests.stopOnFailures', next.stopOnFailures)
        await preferences.update('securityTests.timeoutMs', next.timeoutMs)
        return this.securityTests()
    }

    /**
     * Rules from `tapline.rules`, normalised (ids, `enabled`). With `resolve`, map-local
     * files are made absolute against the workspace for the agent; the editor gets them
     * as written so relative paths survive a round trip.
     */
    rules(resolve = false): Rule[] {
        const config = preferences
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
        return config
            .get<Rule[]>('rules', [])
            .filter((rule) => rule && typeof rule === 'object' && rule.kind)
            .map((rule, index) => ({
                ...rule,
                id: rule.id || `${rule.kind}-${index}`,
                enabled: rule.enabled !== false,
                ...(resolve &&
                rule.kind === 'mapLocal' &&
                rule.file &&
                !isAbsolute(rule.file) &&
                root
                    ? { file: join(root, rule.file) }
                    : {})
            }))
    }

    /** Persist rules to the user's settings; the change event pushes them to the agent. */
    async saveRules(rules: Rule[]) {
        await preferences.update('rules', rules)
    }

    /** Session definitions from `tapline.sessions`, deduplicated by id and auth fingerprint. */
    sessions(): Session[] {
        return dedupeSessions(preferences.get<Session[]>('sessions', []))
    }

    /** Replace the whole session list, dropping duplicate sessions. */
    async setSessions(sessions: Session[]) {
        const deduped = dedupeSessions(sessions)
        await preferences.update('sessions', deduped)
        this.sessionsCache = deduped
    }

    /** Requests sent to Sessions from the request table, in send order. */
    sessionEntries(): SessionEntry[] {
        return [...this.sessionEntriesCache]
    }

    /** Save `t` in Sessions as the next `#n` for its host, keeping a reference to it. */
    async sendToSessions(t: Transaction): Promise<SessionEntry> {
        const entry = nextSessionEntry(this.sessionEntriesCache, t)
        // Already sent: nextSessionEntry returned the stored entry, so nothing changes.
        if (this.sessionEntriesCache.includes(entry)) return entry
        this.sessionEntriesCache = [...this.sessionEntriesCache, entry]
        await this.context.globalState.update(this.sessionEntriesKey, this.sessionEntriesCache)
        this.events.fire({ type: 'state', state: this.state })
        return entry
    }

    private async storeSessionEntries(entries: SessionEntry[]) {
        this.sessionEntriesCache = entries
        await this.context.globalState.update(this.sessionEntriesKey, this.sessionEntriesCache)
        this.events.fire({ type: 'state', state: this.state })
    }

    /** Forget every request sent to Sessions; the tree lists them from this cache. */
    async clearSessionEntries() {
        if (this.sessionEntriesCache.length) await this.storeSessionEntries([])
    }

    /** Forget the requests sent to Sessions for one host; captured requests are kept. */
    async clearSessionEntriesForHost(host: string) {
        const entries = this.sessionEntriesCache.filter((e) => e.host !== host)
        if (entries.length !== this.sessionEntriesCache.length)
            await this.storeSessionEntries(entries)
    }

    /** Forget one request sent to Sessions; the captured request it points to is kept. */
    async removeSessionEntry(id: string) {
        const entries = this.sessionEntriesCache.filter((e) => e.id !== id)
        if (entries.length !== this.sessionEntriesCache.length)
            await this.storeSessionEntries(entries)
    }

    /** The session explicitly assigned to a transaction, else the host-matched session. */
    sessionFor(transaction: Transaction): Session | undefined {
        const explicit = this.sessionAssignments.get(transaction.id)
        if (explicit) {
            const found = this.sessions().find((s) => s.id === explicit)
            if (found) return found
        }
        return sessionForHost(this.sessions(), transaction.host)
    }

    /** Assign `sessionId` (or `undefined` to clear) to the given transactions. */
    async setSessionOn(ids: string[], sessionId: string | undefined) {
        const changed = new Set<string>()
        for (const id of ids) {
            const t = this.transactions.get(id)
            if (!t) {
                this.sessionAssignments.delete(id)
                continue
            }
            if (sessionId) this.sessionAssignments.set(id, sessionId)
            else this.sessionAssignments.delete(id)
            changed.add(id)
            t.session = sessionId
        }
        await this.context.globalState.update(
            this.sessionAssignmentsKey,
            Object.fromEntries(this.sessionAssignments)
        )
        this.events.fire({ type: 'state', state: this.state })
        for (const id of changed) {
            const t = this.transactions.get(id)
            if (t)
                this.events.fire({
                    type: 'transaction',
                    transaction: t
                })
        }
    }

    /** Merge the owning session's auth method into a request being composed/replayed. */
    mergeSessionHeaders(request: ComposeRequest): ComposeRequest {
        const transaction = this.transactions.get(request.replayOf ?? '')
        let session = transaction ? this.sessionFor(transaction) : undefined
        if (!session) {
            try {
                session = sessionForHost(
                    this.sessions().filter((s) => s.hostPatterns.length > 0),
                    new URL(request.url).hostname
                )
            } catch {
                return request
            }
        }
        return session ? applySessionAuth(request, session) : request
    }

    /** Send a request with exactly one session's auth method, replacing any auth it carries.
     * `undefined` sends unauthenticated (the request's own auth is stripped). */
    async composeWithSession(
        session: Session | undefined,
        request: ComposeRequest
    ): Promise<Transaction> {
        return this.compose(applySessionAuth(request, session, true))
    }

    get running() {
        return this.state.running
    }
    get recording() {
        return this.state.recording
    }
    get port() {
        return this.state.port
    }
    get certificatePath() {
        return this.state.certificatePath
    }
    get caBundlePath() {
        return this.state.caBundlePath
    }
    get truststorePath() {
        return this.state.truststorePath
    }
    /** URL of the MCP endpoint while the agent serves one. */
    get mcpUrl() {
        return this.state.mcpPort ? `http://127.0.0.1:${this.state.mcpPort}/mcp` : undefined
    }
    get connected() {
        return !!this.socket && !this.socket.destroyed
    }

    /** Connect to a running agent or spawn one; resolves once the mirror is populated. */
    connect(): Promise<void> {
        if (this.disposed) return Promise.reject(new Error('Tapline client is disposed'))
        if (this.ready) return this.ready
        this.ready = this.establish().catch((error) => {
            this.socket?.destroy()
            this.ready = undefined
            throw error
        })
        return this.ready
    }

    /** Build stamp of the bundled agent script; compared with the running agent's. */
    private build() {
        try {
            return statSync(join(this.context.extensionPath, 'dist', 'agent.js')).mtimeMs
        } catch {
            return undefined
        }
    }

    private async establish(): Promise<void> {
        if (this.disposed) throw new Error('Tapline client is disposed')
        const directory = this.context.globalStorageUri.fsPath
        const path = pipePath(directory)
        const socket = await this.openAgent(directory, path)
        this.attach(socket)
        this.state = await this.request('hello', {
            settings: this.settings(),
            sessionId: this.session || undefined,
            workspaceName: vscode.workspace.name
        })
        const build = this.build()
        const version = this.context.extension?.packageJSON.version as string | undefined
        if (needsAgentUpgrade(version, this.state, build)) {
            await this.upgrade(socket, directory)
            return
        }
        // Same/newer releases must not restart each other across window reloads.
        if (build && this.state.build !== build)
            this.output.info(
                `Reusing compatible capture agent ${this.state.agentVersion ?? ''} (pid ${this.state.pid}) from another build.`
            )
        await this.resync(30000)
    }

    private async openAgent(directory: string, path: string) {
        let socket = await this.dial(path).catch(() => undefined)
        if (!socket) {
            this.spawnAgent(directory, path)
            const deadline = Date.now() + 10000
            while (!socket) {
                await new Promise((r) => setTimeout(r, 150))
                if (this.disposed) throw new Error('Tapline client is disposed')
                socket = await this.dial(path).catch(() => undefined)
                if (!socket && Date.now() > deadline)
                    throw new Error(
                        vscode.l10n.t(
                            'The Tapline capture agent did not start. See the Tapline output channel.'
                        )
                    )
            }
        }
        return socket
    }

    /** Start and health-check the replacement before asking the existing agent to exit. */
    private async upgrade(previous: net.Socket, directory: string) {
        const previousState = this.state
        let replacement: net.Socket | undefined
        let retired = false
        this.upgrading = true
        this.retiringSocket = previous
        try {
            const stagingPath = pipePath(`${directory}:upgrade:${randomUUID()}`)
            replacement = await this.openAgent(directory, stagingPath)
            this.attach(replacement)
            await this.request('hello', {
                settings: { ...this.settings(), mcpPort: 0 },
                sessionId: this.session,
                workspaceName: vscode.workspace.name
            })
            // Starting the core verifies the new binary and allocates its capture port.
            // Keep MCP on the old agent until it releases the shared endpoint.
            await this.request('start', {})
            await this.request('snapshot', {}, 30000)
            if (!previousState.running) await this.request('stop', {}, 30000)
            if (!previousState.recording) await this.request('record', { value: false }, 30000)
            await this.retire(previous)
            retired = true
            await this.request('promote', {}, 30000)
            await this.request('settings', { settings: this.settings() }, 30000)
            await this.resync(30000)
            this.output.info(`Capture agent upgraded successfully (pid ${this.state.pid})`)
        } catch (error) {
            replacement?.destroy()
            if (!retired && !previous.destroyed && !this.disposed) {
                this.socket = previous
                this.state = previousState
                this.output.warn(
                    `Capture agent upgrade failed; keeping the previous version: ${String(error)}`
                )
                await this.resync(30000)
            } else throw error
        } finally {
            this.upgrading = false
            this.retiringSocket = undefined
        }
    }

    /** The old socket is no longer the active RPC channel during staging. */
    private retire(socket: net.Socket) {
        if (socket.destroyed) return Promise.resolve()
        return new Promise<void>((resolve, reject) => {
            const id = ++this.sequence
            const lines = createInterface({ input: socket })
            const finish = (error?: Error) => {
                clearTimeout(timer)
                lines.close()
                socket.off('close', closed)
                socket.off('error', failed)
                if (error) reject(error)
                else resolve()
            }
            const closed = () => finish()
            const failed = (error: Error) => finish(error)
            const timer = setTimeout(
                () => finish(new Error('The older capture agent did not exit')),
                30000
            )
            socket.once('close', closed)
            socket.once('error', failed)
            lines.on('line', (line) => {
                try {
                    const message = JSON.parse(line) as Message
                    if ('id' in message && message.id === id && 'error' in message)
                        finish(new Error(message.error))
                } catch {
                    /* Ignore unrelated malformed messages. */
                }
            })
            socket.write(JSON.stringify({ id, method: 'shutdown' }) + '\n')
        })
    }

    private dial(path: string) {
        return new Promise<net.Socket>((resolve, reject) => {
            const socket = net.connect(path)
            socket.setTimeout(3000, () => socket.destroy(new Error('Agent connection timed out')))
            socket.once('connect', () => {
                socket.setTimeout(0)
                resolve(socket)
            })
            socket.once('error', (error) => {
                socket.destroy()
                reject(error)
            })
        })
    }

    private spawnAgent(directory: string, path: string) {
        const script = join(this.context.extensionPath, 'dist', 'agent.js')
        const core = corePath(this.context)
        this.output.info(`Starting capture agent: ${script} (core ${core})`)
        // The extension host is Electron; ELECTRON_RUN_AS_NODE turns the same binary
        // into a plain Node runtime for the detached agent.
        const child = spawn(process.execPath, [script, directory, core, path], {
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
            windowsHide: true
        })
        createInterface({ input: child.stdout! }).on('line', (line) =>
            this.output.debug(`agent: ${line}`)
        )
        createInterface({ input: child.stderr! }).on('line', (line) =>
            this.output.warn(`agent: ${line}`)
        )
        child.on('exit', (code) => this.output.info(`Capture agent exited (${code})`))
        child.on('error', (error) =>
            this.output.error(`Capture agent spawn failed: ${error.message}`)
        )
        child.unref()
    }

    private attach(socket: net.Socket) {
        this.socket = socket
        socket.setNoDelay(true)
        const lines = createInterface({ input: socket })
        lines.on('error', () => socket.destroy())
        lines.on('line', (line) => {
            if (this.socket !== socket) return
            let message: Message
            try {
                message = JSON.parse(line)
            } catch {
                return
            }
            if ('event' in message) {
                if (!this.upgrading) this.receive(message.event)
            } else {
                const waiter = this.pending.get(message.id)
                if (!waiter) return
                this.pending.delete(message.id)
                if ('error' in message) waiter.reject(new Error(message.error))
                else waiter.resolve(message.result)
            }
        })
        socket.on('error', (error) => this.output.error(`agent connection: ${error.message}`))
        socket.on('close', () => {
            if (this.socket !== socket) return
            this.socket = undefined
            if (!this.upgrading) this.ready = undefined
            for (const waiter of this.pending.values())
                waiter.reject(
                    new Error(vscode.l10n.t('Lost connection to the Tapline capture agent'))
                )
            this.pending.clear()
            this.state = { ...this.state, running: false, clients: 0 }
            this.events.fire({ type: 'state', state: this.state })
            if (!this.disposed && !this.upgrading)
                setTimeout(() => void this.connect().catch(() => {}), 1000)
        })
    }

    private receive(event: Event) {
        if (event.type === 'transaction')
            this.transactions.set(event.transaction.id, event.transaction)
        else if (event.type === 'removed') {
            for (const id of event.ids) this.transactions.delete(id)
        } else if (event.type === 'state') this.state = event.state
        else if (event.type === 'interceptors')
            this.state = {
                ...this.state,
                interceptorsActive: event.active,
                intercepting: event.intercepting,
                requestInterceptors: event.requestInterceptors,
                responseInterceptors: event.responseInterceptors
            }
        else if (event.type === 'log') {
            const log = event.log
            if (log.level === 'error') this.output.error(log.message)
            else if (log.level === 'warn') this.output.warn(log.message)
            else this.output.info(log.message)
        } else if (event.type === 'rules') {
            // The agent already applies the change; storing it here keeps it across restarts
            // and shows it in the rules editor. The agent waits for the answer.
            const { change, ack, deadline } = event
            this.ruleSaves = this.ruleSaves
                .then(() => {
                    // By then the agent has undone the change and reported it as failed.
                    if (Date.now() > deadline) throw new Error('The rule change arrived too late')
                    return this.saveRules(applyRuleChange(this.rules(), change))
                })
                .then(
                    () => this.call('rulesSaved', { ack }),
                    (error) => {
                        this.output.error(String(error))
                        return this.call('rulesSaved', { ack, error: String(error) })
                    }
                )
                .catch((error) => this.output.error(String(error)))
            return
        } else if (event.type === 'reset') {
            void this.resync().catch((error) => this.output.error(String(error)))
            return
        }
        this.events.fire(event)
    }

    /** `reset` means the agent's transaction set changed (clear/delete). */
    private async resync(timeout = 0) {
        await this.request('snapshot', {}, timeout, (snapshot) => {
            // Apply before readline delivers subsequent events from the same socket chunk.
            this.transactions.clear()
            for (const t of snapshot.transactions) this.transactions.set(t.id, t)
            this.state = snapshot.state
            // The final upgrade snapshot also ends suppression of live events.
            this.upgrading = false
            this.events.fire({ type: 'state', state: this.state })
        })
    }

    async call<M extends Method>(
        method: M,
        args: Args<M>,
        signal?: AbortSignal
    ): Promise<Responses[M]> {
        await this.connect()
        return this.request(method, args, undefined, undefined, signal)
    }

    /** Handshake uses the wire directly; public calls wait for hello and the snapshot. */
    private request<M extends Method>(
        method: M,
        args: Args<M>,
        timeout = ['hello', 'start', 'shutdown'].includes(method) ? 30000 : 0,
        onResponse?: (value: Responses[M]) => void,
        signal?: AbortSignal
    ): Promise<Responses[M]> {
        const socket = this.socket
        if (!socket || socket.destroyed)
            return Promise.reject(
                new Error(vscode.l10n.t('Lost connection to the Tapline capture agent'))
            )
        const id = ++this.sequence
        return new Promise<Responses[M]>((resolve, reject) => {
            // Normal RPCs can queue behind a long replay or a user's breakpoint edit.
            // Bound startup/handshake only; do not interrupt those capture operations.
            let settled = false
            const timer = !timeout
                ? undefined
                : setTimeout(() => {
                      const error = new Error(
                          vscode.l10n.t(
                              'Tapline capture agent timed out while handling {0}. See the Tapline output channel.',
                              method
                          )
                      )
                      this.output.error(error.message)
                      this.pending.get(id)?.reject(error)
                      socket.destroy()
                  }, timeout)
            const finish = () => {
                clearTimeout(timer)
                this.pending.delete(id)
                settled = true
            }
            const onAbort = () => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                this.pending.delete(id)
                reject(new Error(vscode.l10n.t('Request aborted')))
            }
            if (signal?.aborted) onAbort()
            else signal?.addEventListener('abort', onAbort, { once: true })
            this.pending.set(id, {
                resolve: (value) => {
                    finish()
                    try {
                        onResponse?.(value as Responses[M])
                        resolve(value as Responses[M])
                    } catch (error) {
                        reject(error)
                    }
                },
                reject: (error) => {
                    finish()
                    reject(error)
                }
            })
            socket.write(JSON.stringify({ id, method, ...args }) + '\n')
        })
    }

    private async apply(promise: Promise<AgentState>) {
        this.state = await promise
        this.events.fire({ type: 'state', state: this.state })
    }
    start() {
        return this.apply(this.call('start', {}))
    }
    stop() {
        return this.apply(this.call('stop', {}))
    }
    setRecording(value: boolean) {
        return this.apply(this.call('record', { value }))
    }
    async clear() {
        await this.call('clear', {})
    }
    /** Notify all listeners (traffic tree, stats view) that the transaction set
     *  changed outside the normal agent event stream (e.g. after loading a project). */
    notify() {
        this.events.fire({ type: 'projectLoaded' })
    }
    async delete(ids: string[]) {
        await this.call('delete', { ids })
    }
    compose(request: ComposeRequest, options?: { signal?: AbortSignal }) {
        return this.call('compose', { request }, options?.signal)
    }
    importTransactions(transactions: Transaction[]) {
        return this.call('importTransactions', { transactions })
    }
    resume(id: string, edit?: BreakpointEdit) {
        return this.apply(this.call('resume', { transaction: id, edit }))
    }
    abort(id: string) {
        return this.apply(this.call('abort', { transaction: id }))
    }
    /** Interceptor management. */
    async listInterceptors() {
        return this.call('listInterceptors', {})
    }
    addRequestInterceptor(interceptor: RequestInterceptor) {
        return this.call('addRequestInterceptor', { interceptor })
    }
    addResponseInterceptor(interceptor: ResponseInterceptor) {
        return this.call('addResponseInterceptor', { interceptor })
    }
    removeRequestInterceptor(id: string) {
        return this.call('removeRequestInterceptor', { id })
    }
    removeResponseInterceptor(id: string) {
        return this.call('removeResponseInterceptor', { id })
    }
    setInterceptorsActive(active: boolean) {
        return this.call('setInterceptorsActive', { active })
    }
    /** Hold every request and response at a breakpoint while active. */
    setIntercepting(active: boolean) {
        return this.call('setIntercepting', { active })
    }

    dispose() {
        this.disposed = true
        this.socket?.destroy()
        this.retiringSocket?.destroy()
        this.events.dispose()
        this.output.dispose()
    }
}
