// One shared agent and sing-box process; every VS Code window is its own capture session.
import { createInterface } from 'node:readline'
import net from 'node:net'
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { SharedCore } from './sharedCore'
import { Engine } from '../core/engine'
import {
    requestInterceptorFromDescriptor,
    responseInterceptorFromDescriptor
} from '../core/interceptors'
import { McpEndpoint } from './mcp/endpoint'
import {
    applyRuleChange,
    type AgentState,
    type Event,
    type RequestContext,
    type SecurityTests
} from '../shared/model'
import { pipePath } from './paths'
import type { Message, Request, Responses } from './protocol'

const [directory, corePath, stagingPath] = process.argv.slice(2)
if (!directory || !corePath) {
    process.stderr.write('usage: agent <storage-directory> <sing-box-path> [staging-pipe]\n')
    process.exit(2)
}
mkdirSync(directory, { recursive: true, mode: 0o700 })
/** Identifies the running build for client diagnostics. */
const build = statSync(process.argv[1]).mtimeMs
const clients = new Map<net.Socket, string>()
interface Session {
    engine: Engine
    name: string
    preferredPort: number
    timer?: NodeJS.Timeout
    /** Ordered request groups sent from the table for MCP clients, newest last. */
    contexts: RequestContext[]
}
const sessions = new Map<string, Session>()
const core = new SharedCore(directory, corePath)
const mcp = new McpEndpoint(
    {
        sessions: () =>
            [...sessions]
                .filter(([id]) => [...clients.values()].includes(id))
                .map(([id, session]) => ({
                    sessionId: id,
                    workspaceName: session.name,
                    ...state(id)
                })),
        select: (id?: string) => {
            const active = [...new Set(clients.values())].filter(
                (id) => Boolean(id) && sessions.has(id)
            )
            if (!id && active.length === 1) id = active[0]
            if (!id || !active.includes(id)) throw new Error('Specify sessionId from list_sessions')
            const sessionId = id
            return {
                transactions: sessions.get(id)!.engine.transactions,
                contexts: sessions.get(sessionId)!.contexts,
                requestLimit: sessions.get(id)!.engine.settings.mcpAnalysisRequestLimit,
                state: () => state(sessionId),
                rules: () => sessions.get(sessionId)!.engine.settings.rules,
                ruleChanges: sessions.get(id)!.engine.settings.mcpRuleChanges,
                call: <M extends Request['method']>(method: M, args: object) =>
                    dispatch({ method, ...args } as Request, sessionId) as Promise<Responses[M]>
            }
        }
    },
    (message) => process.stdout.write(message + '\n')
)
/** Rule changes waiting for a window to confirm it stored them, by `ack`. */
const ruleSaves = new Map<string, (error?: string) => void>()
let ruleSaveSequence = 0
/** One rule change at a time, so undoing a refused one restores exactly what it changed. */
let ruleChanges: Promise<unknown> = Promise.resolve()
const RULE_SAVE_TIMEOUT = 5000
let operations: Promise<unknown> = Promise.resolve()
function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = operations.then(operation)
    operations = result.then(
        () => {},
        () => {}
    )
    return result
}
let mcpRetry: NodeJS.Timeout | undefined
/**
 * Serve MCP on `port` (0 stops it). A port in use is usually the agent of another build,
 * kept alive by a window that has not reloaded yet, so keep trying until it is free.
 */
async function listenMcp(port: number, retrying = false) {
    clearTimeout(mcpRetry)
    // The settings may have moved or turned off the endpoint while this was waiting.
    if (retrying && ![...sessions.values()].some((s) => s.engine.settings.mcpPort === port)) return
    try {
        await mcp.listen(port)
        if (retrying)
            for (const id of new Set(clients.values()))
                if (sessions.has(id)) broadcast({ type: 'state', state: state(id) }, id)
    } catch (error) {
        if (!retrying) process.stdout.write(`mcp: ${(error as Error).message}\n`)
        if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE' && !shuttingDown)
            mcpRetry = setTimeout(() => void serial(() => listenMcp(port, true)), 2000).unref()
    }
}
let exitTimer: NodeJS.Timeout | undefined

function state(sessionId: string): AgentState {
    const engine = sessions.get(sessionId)!.engine
    const chain = engine.interceptors
    return {
        running: engine.running,
        recording: engine.recording,
        port: engine.settings.port,
        certificatePath: engine.certificatePath,
        caBundlePath: engine.caBundlePath,
        truststorePath: engine.truststorePath,
        clients: [...clients.values()].filter((id) => id === sessionId).length,
        pid: process.pid,
        corePid: core.pid,
        coreVersion: engine.coreVersion,
        agentVersion: process.env.TAPLINE_VERSION,
        mcpPort: mcp.port,
        build,
        interceptorsActive: chain.active,
        intercepting: engine.intercepting,
        requestInterceptors: chain.listRequestDescriptors(),
        responseInterceptors: chain.listResponseDescriptors()
    }
}
function send(socket: net.Socket, message: Message) {
    if (!socket.destroyed) socket.write(JSON.stringify(message) + '\n')
}
function broadcast(event: Event, sessionId: string) {
    const line = JSON.stringify({ event } satisfies Message) + '\n'
    for (const [socket, id] of clients)
        if (id === sessionId && !socket.destroyed) socket.write(line)
}

function broadcastInterceptors(sessionId: string) {
    const engine = sessions.get(sessionId)!.engine
    const chain = engine.interceptors
    broadcast(
        {
            type: 'interceptors',
            requestInterceptors: chain.listRequestDescriptors(),
            responseInterceptors: chain.listResponseDescriptors(),
            active: chain.active,
            intercepting: engine.intercepting
        },
        sessionId
    )
}
function ensureSession(id: string, name = '') {
    const existing = sessions.get(id)
    if (existing) {
        clearTimeout(existing.timer)
        return existing
    }
    const engine = new Engine(directory, corePath, core)
    const session: Session = { engine, name, preferredPort: engine.settings.port, contexts: [] }
    engine.settings.port = 0
    core.register(engine, 'tapline-' + createHash('sha256').update(id).digest('hex').slice(0, 32))
    sessions.set(id, session)
    engine.on('event', (event) => {
        if (sessions.get(id)?.engine !== engine) return
        broadcast(event, id)
        if (event.type === 'reset') broadcast({ type: 'state', state: state(id) }, id)
    })
    return session
}

function dispatch(request: Request, sessionId: string): Promise<unknown> {
    if (shuttingDown) return Promise.reject(new Error('Capture agent is shutting down'))
    return ['hello', 'settings', 'rateLimit.update', 'start', 'stop', 'promote'].includes(
        request.method
    )
        ? serial(() => handle(request, sessionId))
        : handle(request, sessionId)
}

async function handle(request: Request, sessionId: string): Promise<unknown> {
    const session = sessions.get(sessionId)
    if (!session) throw new Error('Capture session closed')
    const engine = session.engine
    switch (request.method) {
        case 'hello':
        case 'settings': {
            if (request.method === 'hello') await engine.prepareCertificates()
            // Apply port changes on the next start without changing the live endpoint.
            session.preferredPort = request.settings.port
            engine.settings = {
                ...engine.settings,
                ...request.settings,
                port: engine.settings.port
            }
            engine.enforceEntryLimit()
            void engine.reloadProtos()
            // MCP belongs to the shared agent. Conflicting window settings cannot steal its port.
            const desiredMcp = request.settings.mcpPort
            const others = [...sessions].filter(
                ([id]) => id !== sessionId && [...clients.values()].includes(id)
            )
            if (
                desiredMcp !== mcp.port &&
                (!mcp.port || !others.some(([, s]) => s.engine.settings.mcpPort))
            ) {
                await listenMcp(desiredMcp)
            }
            broadcast({ type: 'state', state: state(sessionId) }, sessionId)
            return state(sessionId)
        }
        case 'rateLimit.update': {
            engine.settings.securityTests = {
                ...engine.settings.securityTests,
                ...request.securityTests
            } as SecurityTests
            return engine.settings.securityTests
        }
        case 'state':
            return state(sessionId)
        case 'snapshot':
            return { state: state(sessionId), transactions: [...engine.transactions.values()] }
        case 'start':
            if (!engine.running) engine.settings.port = session.preferredPort
            try {
                await engine.start()
            } catch (error) {
                engine.settings.port = 0
                throw error
            }
            broadcast({ type: 'state', state: state(sessionId) }, sessionId)
            return state(sessionId)
        case 'stop':
            await engine.stop()
            engine.settings.port = 0
            broadcast({ type: 'state', state: state(sessionId) }, sessionId)
            return state(sessionId)
        case 'record':
            engine.recording = request.value
            broadcast({ type: 'state', state: state(sessionId) }, sessionId)
            return state(sessionId)
        case 'clear':
            engine.clear()
            return state(sessionId)
        case 'delete':
            engine.delete(request.ids)
            return state(sessionId)
        case 'annotate':
            engine.annotate(request.transaction, request)
            return state(sessionId)
        case 'context': {
            const ids = [...new Set(request.ids)].filter((id) => engine.transactions.has(id))
            if (!ids.length) throw new Error('None of the selected requests is still captured')
            // Capture order is the flow order, whatever order the rows were clicked in.
            ids.sort(
                (a, b) =>
                    engine.transactions.get(a)!.sequence - engine.transactions.get(b)!.sequence
            )
            const context: RequestContext = {
                id: `ctx${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
                name: request.name?.trim() || `Context ${session.contexts.length + 1}`,
                createdAt: Date.now(),
                ids
            }
            session.contexts.push(context)
            // shortcut: keep the last 20 groups per session; older ones are mostly replayed
            session.contexts.splice(0, Math.max(0, session.contexts.length - 20))
            return context
        }
        case 'compose':
            return engine.compose(request.request)
        case 'importTransactions':
            engine.importTransactions(request.transactions)
            return state(sessionId)
        case 'resendFrame':
            await engine.resendFrame(request.transaction, request.frame)
            return state(sessionId)
        case 'resume':
            engine.resume(request.transaction, request.edit)
            return state(sessionId)
        case 'abort':
            engine.abort(request.transaction)
            return state(sessionId)
        case 'rules': {
            const { change } = request
            const result = ruleChanges.then(async () => {
                // Effective at once, but only kept when a window stores it: rules live in
                // its settings, and the next settings push would silently drop anything else.
                const previous = engine.settings.rules
                const applied = applyRuleChange(previous, change)
                engine.settings.rules = applied
                const ack = String(++ruleSaveSequence)
                try {
                    await new Promise<void>((resolve, reject) => {
                        const timer = setTimeout(
                            () =>
                                ruleSaves.get(ack)?.(
                                    'the window did not confirm the change in time. Check list_rules before trying again'
                                ),
                            RULE_SAVE_TIMEOUT
                        )
                        ruleSaves.set(ack, (error) => {
                            clearTimeout(timer)
                            ruleSaves.delete(ack)
                            if (error) reject(new Error(`Rules were not saved: ${error}`))
                            else resolve()
                        })
                        const deadline = Date.now() + RULE_SAVE_TIMEOUT
                        broadcast({ type: 'rules', change, ack, deadline }, sessionId)
                    })
                } catch (error) {
                    if (engine.settings.rules === applied) engine.settings.rules = previous
                    throw error
                }
                return engine.settings.rules
            })
            ruleChanges = result.catch(() => {})
            return result
        }
        case 'rulesSaved':
            ruleSaves.get(request.ack)?.(request.error)
            return state(sessionId)
        case 'logs':
            return engine.logs
        case 'listInterceptors': {
            const chain = engine.interceptors
            return {
                active: chain.active,
                intercepting: engine.intercepting,
                requests: chain.listRequestDescriptors(),
                responses: chain.listResponseDescriptors()
            }
        }
        case 'addRequestInterceptor': {
            engine.addRequestInterceptor(requestInterceptorFromDescriptor(request.interceptor))
            broadcastInterceptors(sessionId)
            return { id: request.interceptor.id }
        }
        case 'addResponseInterceptor': {
            engine.addResponseInterceptor(responseInterceptorFromDescriptor(request.interceptor))
            broadcastInterceptors(sessionId)
            return { id: request.interceptor.id }
        }
        case 'removeRequestInterceptor': {
            const result = engine.removeRequestInterceptor(request.id)
            broadcastInterceptors(sessionId)
            return result
        }
        case 'removeResponseInterceptor': {
            const result = engine.removeResponseInterceptor(request.id)
            broadcastInterceptors(sessionId)
            return result
        }
        case 'setInterceptorsActive':
            engine.interceptorsActive = request.active
            broadcastInterceptors(sessionId)
            return engine.interceptorsActive
        case 'setIntercepting':
            engine.intercepting = request.active
            broadcastInterceptors(sessionId)
            return engine.intercepting
        case 'promote':
            if (path !== canonicalPath && !promotedServer) {
                const promoted = net.createServer(acceptClient)
                await new Promise<void>((resolve, reject) => {
                    promoted.once('error', reject)
                    promoted.listen(canonicalPath, () => {
                        promoted.removeListener('error', reject)
                        restrictSocket(canonicalPath)
                        resolve()
                    })
                })
                promotedServer = promoted
            }
            return state(sessionId)
        case 'shutdown':
            setImmediate(() => shutdown(0))
            return state(sessionId)
    }
}

const canonicalPath = pipePath(directory)
const path = stagingPath || canonicalPath
let promotedServer: net.Server | undefined

/**
 * Stop accepting clients first (so a reconnecting client spawns a fresh agent instead
 * of finding this one), then stop capture and exit.
 */
let shuttingDown = false
function shutdown(code: number) {
    if (shuttingDown) return
    shuttingDown = true
    clearTimeout(mcpRetry)
    for (const session of sessions.values()) clearTimeout(session.timer)
    server.close()
    promotedServer?.close()
    if (process.platform !== 'win32') {
        for (const endpoint of promotedServer ? [path, canonicalPath] : [path])
            try {
                unlinkSync(endpoint)
            } catch {}
    }
    void serial(async () => {
        await core.close()
        await mcp.close()
    }).finally(() => process.exit(code))
}

function scheduleExit() {
    clearTimeout(exitTimer)
    // Grace period lets a window reload (extension host restart) reconnect.
    exitTimer = setTimeout(() => {
        if (!clients.size) shutdown(0)
    }, 3000)
}

const acceptClient = (socket: net.Socket) => {
    clearTimeout(exitTimer)
    clients.set(socket, '')
    let greeted = false
    let queue = Promise.resolve()
    // readline forwards input errors separately from the socket's error event.
    const lines = createInterface({ input: socket })
    lines.on('error', () => socket.destroy())
    lines.on('line', (line) => {
        if (line.length > 8 * 1024 * 1024) {
            const sessionId = clients.get(socket)
            if (sessionId) cleanupSession(sessionId)
            return socket.destroy()
        }
        queue = queue.then(async () => {
            let id = 0
            try {
                const parsed = JSON.parse(line) as { id: number } & Request
                id = parsed.id
                if (!greeted && parsed.method !== 'hello') throw new Error('hello first')
                if (greeted && parsed.method === 'hello') throw new Error('Already registered')
                const result =
                    parsed.method === 'hello'
                        ? await serial(async () => {
                              if (socket.destroyed) throw new Error('Client disconnected')
                              if (parsed.method === 'hello') {
                                  const sessionId = parsed.sessionId || 'default'
                                  if (sessionId.length > 256) throw new Error('Invalid sessionId')
                                  ensureSession(sessionId, parsed.workspaceName)
                                  clients.set(socket, sessionId)
                              }
                              return handle(parsed, clients.get(socket)!)
                          })
                        : await dispatch(parsed, clients.get(socket)!)
                greeted = true
                send(socket, { id, result })
            } catch (error) {
                send(socket, { id, error: error instanceof Error ? error.message : String(error) })
            }
        })
    })
    socket.on('error', () => {})
    const cleanupSession = (sessionId: string) => {
        const session = sessions.get(sessionId)
        if (session && ![...clients.values()].includes(sessionId)) {
            session.timer = setTimeout(
                () =>
                    void serial(async () => {
                        if ([...clients.values()].includes(sessionId)) return
                        await session.engine.stop()
                        core.forget(session.engine)
                        sessions.delete(sessionId)
                    }).catch((error) => {
                        process.stderr.write(String(error))
                        shutdown(1)
                    }),
                3000
            )
        }
        if (session) broadcast({ type: 'state', state: state(sessionId) }, sessionId)
    }
    socket.on('close', () => {
        const sessionId = clients.get(socket)!
        clients.delete(socket)
        cleanupSession(sessionId)
        if (!clients.size) scheduleExit()
    })
}
const server = net.createServer(acceptClient)
if (process.platform !== 'win32' && existsSync(path)) {
    // Never steal a live agent's socket; only reclaim a stale file.
    const probe = net.connect(path)
    probe.once('connect', () => {
        probe.destroy()
        process.exit(3)
    })
    probe.once('error', () => {
        unlinkSync(path)
        listen()
    })
} else listen()

/** The socket decides who may drive capture, so keep it to this user. */
function restrictSocket(endpoint: string) {
    if (process.platform === 'win32') return
    try {
        chmodSync(endpoint, 0o600)
    } catch {}
}

function listen() {
    server.once('error', (error) => {
        process.stderr.write(`agent listen failed: ${error.message}\n`)
        process.exit(3)
    })
    server.listen(path, () => {
        restrictSocket(path)
        process.stdout.write(`listening ${path}\n`)
        scheduleExit()
    })
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => shutdown(0))
process.on('uncaughtException', (error) => {
    process.stderr.write(`agent crashed: ${error.stack ?? error}\n`)
    shutdown(1)
})
