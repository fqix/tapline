import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from '../helpers/vscodeMock'

vi.mock('vscode', () => import('../helpers/vscodeMock'))
const { StatsView } = await import('../../extension/views/statsView')

const tx = (overrides: Record<string, unknown> = {}) => ({
    id: 't1',
    sequence: 1,
    timestamp: 0,
    method: 'GET',
    url: 'https://api.example.com/',
    host: 'api.example.com',
    path: '/',
    scheme: 'https',
    client: '127.0.0.1:1',
    state: 'completed',
    status: 200,
    requestHeaders: {},
    responseHeaders: {},
    requestBody: '',
    responseBody: '',
    requestBinary: false,
    responseBinary: false,
    requestBytes: 100,
    responseBytes: 200,
    truncated: false,
    duration: 50,
    tls: true,
    frames: [],
    ...overrides
})

function makeClient() {
    const transactions = new Map<string, unknown>()
    const emitter = new EventEmitter<{ type: string; transaction?: unknown }>()
    return {
        onEvent: (listener: (e: any) => void) => emitter.event(listener),
        transactions,
        running: false,
        sessions: () => [],
        fire: (e: any) => emitter.fire(e)
    } as any
}

function makeTreeView() {
    const selection = new EventEmitter<{ selection: unknown[] }>()
    return {
        onDidChangeSelection: selection.event,
        fire: (s: unknown[]) => selection.fire({ selection: s })
    } as any
}

function makeWebviewView() {
    const postMessage = vi.fn()
    let receiveCb: ((m: any) => void) | undefined
    return {
        webview: {
            options: undefined,
            html: undefined,
            postMessage,
            onDidReceiveMessage: (fn: (m: any) => void) => {
                receiveCb = fn
                return { dispose() {} }
            }
        },
        onDidDispose: () => ({ dispose() {} }),
        postMessage,
        receive: (m: any) => receiveCb?.(m)
    } as any
}

describe('StatsView', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('posts a stats snapshot with the expected payload shape', () => {
        const client = makeClient()
        client.transactions.set('t1', tx({ host: 'api.example.com', status: 200 }))
        const view = makeWebviewView()
        const stats = new StatsView(client, makeTreeView(), async () => [])
        void stats.resolveWebviewView(view, {} as any, {} as any)
        const message = view.postMessage.mock.calls[0][0]
        expect(message.type).toBe('stats')
        expect(message.snapshot).toMatchObject({
            scope: { kind: 'all' },
            running: false,
            requests: 1,
            inflight: 0,
            errors: 0,
            sent: 100,
            received: 200,
            duration: 0,
            status: { '2xx': 1, '3xx': 0, '4xx': 0, '5xx': 0 },
            hosts: [{ host: 'api.example.com', requests: 1 }]
        })
        stats.dispose()
    })

    it('debounces capture-driven updates into a single post', () => {
        vi.useFakeTimers()
        const client = makeClient()
        const view = makeWebviewView()
        const stats = new StatsView(client, makeTreeView(), async () => [])
        void stats.resolveWebviewView(view, {} as any, {} as any)
        expect(view.postMessage).toHaveBeenCalledTimes(1)
        client.fire({ type: 'transaction', transaction: tx({ id: 't2' }) })
        client.fire({ type: 'transaction', transaction: tx({ id: 't3' }) })
        client.fire({ type: 'transaction', transaction: tx({ id: 't4' }) })
        // Debounced: still a single post while the timer is pending.
        expect(view.postMessage).toHaveBeenCalledTimes(1)
        vi.advanceTimersByTime(300)
        expect(view.postMessage).toHaveBeenCalledTimes(2)
        stats.dispose()
    })

    it('reposts a snapshot with the new transaction when one arrives after the view opens', () => {
        vi.useFakeTimers()
        const client = makeClient()
        const view = makeWebviewView()
        const stats = new StatsView(client, makeTreeView(), async () => [])
        void stats.resolveWebviewView(view, {} as any, {} as any)
        // The real client stores the transaction before firing the event.
        client.transactions.set('t2', tx({ id: 't2' }))
        client.fire({ type: 'transaction', transaction: tx({ id: 't2' }) })
        vi.advanceTimersByTime(300)
        const message = view.postMessage.mock.calls.at(-1)[0]
        expect(message.snapshot.requests).toBe(1)
        expect(message.snapshot.hosts).toEqual([{ host: 'api.example.com', requests: 1 }])
        stats.dispose()
    })

    it('scopes to the selected host and resets to All on clear', () => {
        const client = makeClient()
        client.transactions.set('t1', tx({ host: 'api.example.com', status: 200 }))
        client.transactions.set('t2', tx({ host: 'other.example.com', status: 200 }))
        const treeView = makeTreeView()
        const view = makeWebviewView()
        const stats = new StatsView(client, treeView, async () => [])
        void stats.resolveWebviewView(view, {} as any, {} as any)

        treeView.fire([{ kind: 'host', host: 'api.example.com' }])
        let message = view.postMessage.mock.calls.at(-1)[0]
        expect(message.snapshot.scope).toEqual({ kind: 'host', host: 'api.example.com' })
        expect(message.snapshot.requests).toBe(1)

        treeView.fire([])
        message = view.postMessage.mock.calls.at(-1)[0]
        expect(message.snapshot.scope).toEqual({ kind: 'all' })
        expect(message.snapshot.requests).toBe(2)
        stats.dispose()
    })

    it('resets scope to All when the webview requests it', () => {
        const client = makeClient()
        client.transactions.set('t1', tx({ host: 'api.example.com', status: 200 }))
        const treeView = makeTreeView()
        const view = makeWebviewView()
        const stats = new StatsView(client, treeView, async () => [])
        void stats.resolveWebviewView(view, {} as any, {} as any)

        treeView.fire([{ kind: 'host', host: 'api.example.com' }])
        expect(view.postMessage.mock.calls.at(-1)[0].snapshot.scope).toEqual({
            kind: 'host',
            host: 'api.example.com'
        })

        view.receive({ type: 'statsScope', scope: 'all' })
        expect(view.postMessage.mock.calls.at(-1)[0].snapshot.scope).toEqual({ kind: 'all' })
        stats.dispose()
    })
})
