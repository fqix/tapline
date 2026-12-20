import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { join } from 'node:path'
import { Duplex, Readable, Transform } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { expectedCoreHash } from './coreHash'
import type { RootIdentity } from './certificate'
import { Streams } from './streams'
import { Wire } from './wire'

/** Client endpoint as reported by the core for one session. */
export interface Client {
    remoteAddress: string
    remotePort: number
}

export type WireHeaders = Record<string, string | string[]>

export interface RequestInfo {
    method: string
    url: string
    httpVersion?: string
    headers: WireHeaders
    client: Client
    /**
     * Reads the whole request body. Once called the inspector no longer streams it
     * through; the decision's `body` (or the buffered bytes) is sent instead.
     */
    body(): Promise<Buffer>
}
export interface ResponseInfo {
    status: number
    statusMessage?: string
    httpVersion?: string
    headers: WireHeaders
    timings?: Record<string, number>
    /** Upstream endpoint (`ip:port`) the response came from. */
    address?: string
    /** As for requests: reading the body switches from streaming to buffering. */
    body(): Promise<Buffer>
}

export interface Throttle {
    /** Delay before the request is forwarded (or the response is answered). */
    latencyMs?: number
    /** Body bandwidth cap in kilobits per second, both directions. */
    kbps?: number
}

/** What the engine wants done with a request after recording it and applying its rules. */
export interface RequestDecision {
    method?: string
    url?: string
    headers?: WireHeaders
    /** Replacement body; the recorded body is what is sent. */
    body?: Buffer
    /** Answer from Tapline without contacting the server. */
    local?: { status: number; headers: WireHeaders; body: Buffer }
    /** Fail the request with a 502 (breakpoint abort). */
    abort?: string
    /** With `abort`: drop the client's connection instead of answering with the 502. */
    disconnect?: boolean
    throttle?: Throttle
}
export interface ResponseDecision {
    status?: number
    headers?: WireHeaders
    body?: Buffer
    abort?: string
    /** With `abort`: drop the client's connection instead of answering. */
    disconnect?: boolean
    throttle?: Throttle
}

/** Callbacks the engine implements. The inspector relays bytes; the engine records. */
export interface Handlers {
    connect(id: string, host: string, port: number, client: Client): boolean
    tunnelBytes(id: string, direction: 'send' | 'receive', count: number): void
    /** The opaque tunnel reached its server. */
    upstreamConnected(id: string, address: string): void
    request(id: string, info: RequestInfo): Promise<RequestDecision | void> | RequestDecision | void
    requestData(id: string, chunk: Buffer): void
    requestEnd(id: string, trailers: Record<string, string>): void
    response(
        id: string,
        info: ResponseInfo
    ): Promise<ResponseDecision | void> | ResponseDecision | void
    responseData(id: string, chunk: Buffer): void
    responseEnd(id: string, trailers: Record<string, string>): void
    websocket(
        id: string,
        url: string,
        headers: Record<string, string | string[]>,
        client: Client
    ): void
    frame(id: string, fromServer: boolean, data: Buffer, binary: boolean): void
    closed(id: string, aborted: boolean): void
    failure(id: string, error: string): void
    log(message: string, level?: 'info' | 'warn' | 'error'): void
}

export interface InspectorOptions {
    dynamicInbounds?: boolean
    bindSession?(id: string, inbound: string): void
    corePath: string
    directory: string
    host: string
    port: number
    root: RootIdentity
    /** Whether TLS for this host is decrypted (else the CONNECT is tunnelled). */
    intercept(host: string, inbound?: string): boolean
    /** Extra PEM CA the core should trust for upstream servers (tests, private CAs). */
    upstreamCA?: string
    /** Whether the session accepts any upstream certificate; read per request, it is a live setting. */
    insecureUpstream?(id: string): boolean
}

export function coreConfig(host: string, port: number) {
    return {
        log: { level: 'info', output: 'stderr', disabled: false, timestamp: false },
        services: [{ type: 'tapline-inspector', tag: 'inspector' }],
        inbounds: [{ type: 'tapline-mixed', tag: 'proxy', listen: host, listen_port: port }],
        outbounds: [{ type: 'tapline-inspect', tag: 'inspect', inspector: 'inspector' }],
        route: {
            final: 'inspect',
            rules: [
                { network: 'udp', action: 'sniff', sniffer: ['quic'], timeout: '300ms' },
                { network: 'udp', protocol: 'quic', action: 'route', outbound: 'inspect' },
                { network: 'udp', action: 'reject' }
            ]
        }
    }
}

/** Read a stream to its end. */
export function collect(source: Readable): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        source.on('data', (chunk: Buffer) => chunks.push(chunk))
        source.once('end', () => resolve(Buffer.concat(chunks)))
        source.once('error', reject)
    })
}

/** Paces bytes to `kbps` kilobits per second in 4 KiB slices. */
export function pacer(kbps: number) {
    const bytesPerMs = (kbps * 1000) / 8 / 1000
    let readyAt = Date.now()
    return new Transform({
        async transform(chunk: Buffer, _encoding, done) {
            try {
                for (let offset = 0; offset < chunk.length; offset += 4096) {
                    const slice = chunk.subarray(offset, offset + 4096)
                    readyAt = Math.max(readyAt, Date.now()) + slice.length / bytesPerMs
                    const wait = readyAt - Date.now()
                    if (wait > 0) await sleep(wait)
                    this.push(slice)
                }
                done()
            } catch (error) {
                done(error as Error)
            }
        }
    })
}

/** Verify the bundled core before executing it.
 *
 * The expected sha256 is baked into the extension bundle (`src/core/coreHash.ts`,
 * generated by `scripts/build-core.mjs` for every target), so authenticate the binary
 * against a hash that travels with the extension code instead of only against a
 * manifest stored next to the binary. An attacker who can replace both still wins,
 * so this raises the bar from accidental-corruption detection to tamper resistance;
 * it is not a substitute for code signing the VSIX.
 */
export async function verifyCore(corePath: string) {
    const hash = createHash('sha256').update(await readFile(corePath)).digest('hex')
    // A `TAPLINE_TEST_CORE` override points at a foreign binary; don't hold it to the baked
    // hash (only the manifest's self-check still applies).
    const expected = !process.env.TAPLINE_TEST_CORE
        ? expectedCoreHash[`${process.platform}-${process.arch}`]
        : undefined
    if (expected !== undefined && expected !== hash)
        throw new Error('Bundled sing-box core failed its integrity check')
    const manifest = JSON.parse(await readFile(corePath + '.build.json', 'utf8'))
    if (manifest.sha256 !== hash)
        throw new Error('Bundled sing-box core failed its integrity check')
    return manifest as { version: string; target: string }
}

/**
 * Owns one sing-box child and speaks the inspector IPC on its stdin/stdout.
 * Session streams: `<id>:request:in|out`, `<id>:response:in|out`, `<id>:tunnel:in|out`.
 */
export class Inspector {
    port = 0
    get pid() {
        return this.child?.pid
    }
    private child?: ChildProcess
    private wire?: Wire
    private streams?: Streams
    private directory?: string
    private tunnels = new Map<string, Duplex>()
    private sessions = new Set<string>()
    private stopping?: Promise<void>
    private websocketSend = false
    private dynamicInbounds = false
    private controls = new Map<
        string,
        { resolve(port: number): void; reject(error: Error): void }
    >()
    private pendingSends = new Map<string, (error?: Error) => void>()
    private exitHandlers: ((error: Error) => void)[] = []

    constructor(
        private options: InspectorOptions,
        private handlers: Handlers
    ) {}

    onExit(handler: (error: Error) => void) {
        this.exitHandlers.push(handler)
    }

    private send(message: Record<string, unknown>) {
        this.wire?.send(message)
    }

    sendWebSocket(session: string, data: Buffer, binary: boolean): Promise<void> {
        if (!this.websocketSend)
            return Promise.reject(new Error('Rebuild the capture core to enable WebSocket resend'))
        if (!this.wire || !this.sessions.has(session))
            return Promise.reject(new Error('WebSocket connection is closed'))
        return new Promise((resolve, reject) => {
            const id = randomUUID()
            const finish = (error?: Error) => {
                clearTimeout(timer)
                this.pendingSends.delete(id)
                error ? reject(error) : resolve()
            }
            const timer = setTimeout(
                () => finish(new Error('WebSocket resend timed out; delivery is unknown')),
                10000
            )
            this.pendingSends.set(id, finish)
            try {
                this.send({ type: 'websocket-send', id, session, data, binary })
            } catch (error) {
                finish(error instanceof Error ? error : new Error(String(error)))
            }
        })
    }

    async inlet(action: 'add' | 'remove', session: string, port = 0): Promise<number> {
        if (!this.dynamicInbounds)
            throw new Error('Rebuild the capture core to enable window isolation')
        const id = randomUUID()
        return new Promise<number>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.controls.delete(id)
                reject(new Error('Core inlet control timed out'))
                // A late add could leave an unowned listener. Fail the core closed.
                void this.stop()
            }, 10000)
            this.controls.set(id, {
                resolve: (port) => {
                    clearTimeout(timer)
                    this.controls.delete(id)
                    resolve(port)
                },
                reject: (error) => {
                    clearTimeout(timer)
                    this.controls.delete(id)
                    reject(error)
                }
            })
            this.send({ type: `inbound-${action}`, id, session, port })
        })
    }

    private fail(id: string, error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        if (this.sessions.delete(id)) this.handlers.failure(id, message)
        this.send({ type: 'abort', id })
        this.streams?.cancel(`${id}:`)
        this.tunnels.get(id)?.destroy()
        this.tunnels.delete(id)
    }

    /**
     * Relay `<id>:<phase>:in` to `<id>:<phase>:out`, tapping every chunk. When the
     * engine buffered or replaced the body, `bytes` are sent instead of the stream
     * (which was, or is being, drained by `buffered`).
     */
    private async relay(
        id: string,
        phase: 'request' | 'response',
        source: Readable & { trailers?: Record<string, string> },
        bytes?: Buffer,
        throttle?: Throttle
    ) {
        const handlers = this.handlers
        const tap = new Transform({
            transform(chunk: Buffer, _encoding, done) {
                if (phase === 'request') handlers.requestData(id, chunk)
                else handlers.responseData(id, chunk)
                done(null, chunk)
            }
        })
        const input = bytes ? Readable.from(bytes.length ? [bytes] : []) : source
        input.on('error', (error) => tap.destroy(error))
        let output: Readable = input.pipe(tap)
        if (throttle?.kbps) output = output.pipe(pacer(throttle.kbps))
        Object.defineProperty(output, 'trailers', { get: () => source.trailers })
        await this.streams!.pipe(`${id}:${phase}:out`, output)
        const trailers = source.trailers ?? {}
        if (phase === 'request') handlers.requestEnd(id, trailers)
        else handlers.responseEnd(id, trailers)
    }

    /** Lazily buffers a stream in full; `bytes()` is defined once `read()` was called. */
    private buffered(source: Readable) {
        let pending: Promise<Buffer> | undefined
        let bytes: Buffer | undefined
        return {
            read: () => (pending ??= collect(source).then((b) => (bytes = b))),
            bytes: () => bytes
        }
    }

    /** Answer the request from the engine: headers now, the body over `<id>:request:out`. */
    private async respondLocally(
        id: string,
        local: NonNullable<RequestDecision['local']>,
        drain: () => Promise<Buffer>
    ) {
        // The client's body still has to be drained so the core releases the session.
        const drained = drain().catch(() => Buffer.alloc(0))
        const headers = { ...local.headers, 'content-length': String(local.body.length) }
        this.send({ type: 'request-result', id, local: true, status: local.status, headers })
        await this.streams!.pipe(`${id}:request:out`, Readable.from([local.body]))
        await drained
    }

    private client(socket: any): Client {
        return {
            remoteAddress: String(socket?.remoteAddress ?? ''),
            remotePort: Number(socket?.remotePort ?? 0)
        }
    }

    private async message(message: any) {
        const { id, type } = message
        if (message.stream) return this.streams?.receive(message)
        if (
            this.options.dynamicInbounds &&
            ['connect', 'request', 'websocket'].includes(type) &&
            !message.socket?.inbound
        )
            throw new Error('Missing capture inlet identity')
        if (message.socket?.inbound && id) this.options.bindSession?.(id, message.socket.inbound)
        switch (type) {
            case 'certificate':
                // No custom server certificates: the core mints leaves from the root CA.
                this.send({ type: 'certificate-result', id })
                return
            case 'quic':
                this.send({
                    type: 'quic-result',
                    id,
                    inspect: this.options.intercept(message.host, message.inbound),
                    route: ''
                })
                return
            case 'connect': {
                const target = new URL(`https://${message.request?.url ?? ''}`)
                const host = target.hostname.replace(/^\[|\]$/g, '')
                const port = Number(target.port) || 443
                const client = this.client(message.socket)
                this.sessions.add(id)
                if (this.handlers.connect(id, host, port, client)) {
                    this.send({ type: 'inspect', id })
                    return
                }
                // Opaque tunnel: the core hands both directions to us as streams.
                const socket = Duplex.from({
                    readable: this.streams!.reader(`${id}:tunnel:in`),
                    writable: this.streams!.writer(`${id}:tunnel:out`)
                })
                socket.on('error', () => {})
                this.tunnels.set(id, socket)
                const upstream = net.connect(port, host)
                upstream.setNoDelay(true)
                const head = Buffer.from(message.head ?? [])
                upstream.once('connect', () => {
                    if (upstream.remoteAddress)
                        this.handlers.upstreamConnected(
                            id,
                            `${net.isIPv6(upstream.remoteAddress) ? `[${upstream.remoteAddress}]` : upstream.remoteAddress}:${upstream.remotePort}`
                        )
                    // The core hands us the raw client socket; we answer the CONNECT
                    // ourselves, and that first write is what starts the relay.
                    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
                    if (head.length) upstream.write(head)
                    socket.pipe(upstream)
                    upstream.pipe(socket)
                })
                socket.on('data', (chunk: Buffer) =>
                    this.handlers.tunnelBytes(id, 'send', chunk.length)
                )
                upstream.on('data', (chunk: Buffer) =>
                    this.handlers.tunnelBytes(id, 'receive', chunk.length)
                )
                upstream.once('error', (error) => {
                    if (!upstream.connecting) return
                    socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
                    this.fail(id, error)
                })
                socket.once('close', () => upstream.destroy())
                // Drain the IPC writer before destroying the duplex: an origin
                // can close while its final chunk is still waiting for credit.
                // Destroying now would discard the end message and strand clients.
                socket.once('finish', () => socket.destroy())
                upstream.once('close', () => {
                    if (!upstream.readableEnded) socket.destroy()
                })
                return
            }
            case 'request': {
                const request = message.request ?? {}
                this.sessions.add(id)
                const headers = request.headers ?? {}
                const source = this.streams!.reader(`${id}:request:in`)
                const buffered = this.buffered(source)
                const decision =
                    (await this.handlers.request(id, {
                        method: request.method ?? 'GET',
                        url: request.url,
                        httpVersion: request.httpVersion,
                        headers,
                        client: this.client(message.socket),
                        body: buffered.read
                    })) || {}
                if (!this.sessions.has(id)) return
                if (decision.abort) {
                    this.send({
                        type: 'request-result',
                        id,
                        error: decision.abort,
                        ...(decision.disconnect ? { disconnect: true } : {})
                    })
                    void buffered.read().catch(() => {})
                    return
                }
                if (decision.local) return this.respondLocally(id, decision.local, buffered.read)
                if (decision.throttle?.latencyMs) await sleep(decision.throttle.latencyMs)
                const url = decision.url ?? request.url
                const target = new URL(url)
                const options = {
                    host: target.hostname,
                    port: target.port || (target.protocol === 'https:' ? 443 : 80),
                    path: target.pathname + target.search,
                    method: decision.method ?? request.method ?? 'GET',
                    headers: decision.headers ?? headers,
                    ...(this.options.upstreamCA ? { ca: this.options.upstreamCA } : {}),
                    ...(this.options.insecureUpstream?.(id) ? { insecure: true } : {})
                }
                this.send({ type: 'request-result', id, options, url, route: '' })
                await this.relay(
                    id,
                    'request',
                    source,
                    decision.body ?? buffered.bytes(),
                    decision.throttle
                )
                return
            }
            case 'response': {
                if (!this.sessions.has(id)) return this.send({ type: 'abort', id })
                const response = message.response ?? {}
                const source = this.streams!.reader(`${id}:response:in`)
                const buffered = this.buffered(source)
                const decision =
                    (await this.handlers.response(id, {
                        status: response.statusCode,
                        statusMessage: response.statusMessage,
                        httpVersion: response.httpVersion,
                        headers: response.headers ?? {},
                        timings: message.timings,
                        address: typeof message.address === 'string' ? message.address : undefined,
                        body: buffered.read
                    })) || {}
                if (!this.sessions.has(id)) return
                if (decision.abort) {
                    this.send({
                        type: 'response-result',
                        id,
                        error: decision.abort,
                        ...(decision.disconnect ? { disconnect: true } : {})
                    })
                    void buffered.read().catch(() => {})
                    return
                }
                if (decision.throttle?.latencyMs) await sleep(decision.throttle.latencyMs)
                const headers = decision.headers ?? response.headers ?? {}
                this.send({
                    type: 'response-result',
                    id,
                    status: decision.status ?? response.statusCode,
                    statusMessage: response.statusMessage,
                    headers,
                    rawHeaders: response.rawHeaders
                })
                await this.relay(
                    id,
                    'response',
                    source,
                    decision.body ?? buffered.bytes(),
                    decision.throttle
                )
                return
            }
            case 'upstream-connected':
                if (this.sessions.has(id) && typeof message.address === 'string')
                    this.handlers.upstreamConnected(id, message.address)
                return
            case 'closed':
                this.tunnels.get(id)?.destroy()
                this.tunnels.delete(id)
                this.streams?.cancel(`${id}:`)
                if (this.sessions.delete(id)) this.handlers.closed(id, !!message.aborted)
                return
            case 'failure':
                this.fail(id, new Error(message.error))
                return
            case 'websocket':
                this.sessions.add(id)
                this.handlers.websocket(
                    id,
                    message.url,
                    message.headers ?? {},
                    this.client(message.socket)
                )
                this.send({
                    type: 'websocket-result',
                    id,
                    options: {
                        url: message.url,
                        headers: message.headers,
                        ...(this.options.upstreamCA ? { ca: this.options.upstreamCA } : {}),
                        ...(this.options.insecureUpstream?.(id) ? { insecure: true } : {})
                    },
                    route: ''
                })
                return
            case 'frame': {
                const data = Buffer.from(message.data ?? [])
                this.handlers.frame(
                    message.session ?? id,
                    !!message.fromServer,
                    data,
                    !!message.binary
                )
                this.send({
                    type: 'frame-result',
                    id: message.frameId,
                    data,
                    binary: !!message.binary
                })
                return
            }
        }
    }

    async start(): Promise<void> {
        const { corePath, host, port } = this.options
        const temporary = await mkdtemp(join(this.options.directory, 'core-'))
        this.directory = temporary
        const config = join(temporary, 'config.json')
        const configuration = coreConfig(host, port)
        if (this.options.dynamicInbounds) configuration.inbounds = []
        await writeFile(config, JSON.stringify(configuration), { mode: 0o600 })
        const child = (this.child = spawn(corePath, ['run', '-c', config], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            env: {
                ...process.env,
                TAPLINE_HELPER_STDIN: '1',
                TAPLINE_HELPER_PARENT: String(process.pid)
            }
        }))
        const wire = (this.wire = new Wire(child.stdin!))
        this.streams = new Streams((message) => this.send(message))
        let log = ''
        await new Promise<void>((resolve, reject) => {
            let settled = false
            let inspectorReady = false
            let coreReady = false
            const finish = (error?: Error) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                error ? reject(error) : resolve()
            }
            const fatal = (error: Error) => {
                finish(error)
                if (this.child === child && coreReady && inspectorReady)
                    this.exitHandlers.forEach((h) => h(error))
                void this.stop().catch(() => {})
            }
            const timer = setTimeout(
                () => fatal(new Error(`sing-box startup timed out: ${log}`)),
                15000
            )
            child.stdout!.on('data', (data: Buffer) => {
                try {
                    wire.receive(data)
                } catch (error) {
                    fatal(error instanceof Error ? error : new Error(String(error)))
                }
            })
            child.stderr!.on('data', (data: Buffer) => {
                const text = String(data)
                log = (log + text).slice(-8000)
                for (const line of text.split('\n'))
                    if (line.trim())
                        this.handlers.log(
                            `core: ${line.trim()}`,
                            line.includes('ERROR') || line.includes('FATAL') ? 'error' : 'info'
                        )
                if (log.includes('sing-box started (')) coreReady = true
                if (coreReady && inspectorReady) finish()
            })
            child.on('error', fatal)
            child.stdin!.on('error', fatal)
            child.on('exit', (code) => {
                const error = new Error(`sing-box exited (${code}): ${log.slice(-2000)}`)
                for (const finish of this.pendingSends.values()) finish(error)
                finish(error)
                if (this.child === child) this.exitHandlers.forEach((h) => h(error))
                for (const id of [...this.sessions]) this.fail(id, new Error('sing-box stopped'))
                this.streams?.close()
            })
            wire.on('message', (message: any) => {
                if (message.type === 'ready') {
                    this.websocketSend = message.websocketSend === true
                    this.dynamicInbounds = message.dynamicInbounds === true
                    this.port = message.port
                    inspectorReady = true
                    if (coreReady) finish()
                } else if (message.type === 'inbound-result') {
                    const control = this.controls.get(message.id)
                    if (message.error) control?.reject(new Error(message.error))
                    else control?.resolve(message.port)
                } else if (message.type === 'websocket-send-result') {
                    this.pendingSends.get(message.id)?.(
                        message.error ? new Error(message.error) : undefined
                    )
                } else void this.message(message).catch((error) => this.fail(message.id, error))
            })
            wire.send({ type: 'start', port, host, ingressPort: port, root: this.options.root })
        })
    }

    stop(): Promise<void> {
        return (this.stopping ??= this.shutdown())
    }

    private async shutdown() {
        this.websocketSend = false
        for (const control of this.controls.values()) control.reject(new Error('Core stopped'))
        for (const finish of this.pendingSends.values()) finish(new Error('Capture stopped'))
        const child = this.child
        const exited =
            child?.pid && child.exitCode === null && child.signalCode === null
                ? new Promise<void>((resolve) => child.once('exit', () => resolve()))
                : Promise.resolve()
        this.streams?.close()
        this.child = undefined
        child?.stdin?.end()
        child?.kill()
        const force = setTimeout(() => child?.kill('SIGKILL'), 2000)
        force.unref()
        for (const socket of this.tunnels.values()) socket.destroy()
        this.tunnels.clear()
        this.sessions.clear()
        await exited
        clearTimeout(force)
        if (this.directory) await rm(this.directory, { recursive: true, force: true })
        this.directory = undefined
    }
}
