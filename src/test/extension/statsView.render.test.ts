import { describe, expect, it, vi } from 'vitest'
import vm from 'node:vm'
import { EventEmitter } from '../helpers/vscodeMock'

vi.mock('vscode', () => import('../helpers/vscodeMock'))
const { StatsView } = await import('../../extension/views/statsView')

const tx = {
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
    frames: []
}

function makeClient() {
    const transactions = new Map<string, unknown>([[tx.id, tx]])
    const emitter = new EventEmitter<{ type: string; transaction?: unknown }>()
    return {
        onEvent: (listener: (e: any) => void) => emitter.event(listener),
        transactions,
        running: false,
        sessions: () => [],
        fire: (e: any) => emitter.fire(e)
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

function extractScript(html: string): string {
    const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)
    if (!match) throw new Error('no script in statsView html')
    return match[1]
}

interface El {
    id: string
    textContent: string
    style: Record<string, string>
    addEventListener: (t: string, fn: (e?: any) => void) => void
}

function runScript(script: string, snapshot: unknown) {
    const elements = new Map<string, El>()
    const el = (id: string): El => {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                textContent: '',
                style: {},
                addEventListener: vi.fn()
            })
        }
        return elements.get(id)!
    }
    const messageHandlers: Array<(e: any) => void> = []
    const sandbox = {
        document: { getElementById: el },
        window: {
            addEventListener: (type: string, fn: (e: any) => void) => {
                if (type === 'message') messageHandlers.push(fn)
            }
        },
        acquireVsCodeApi: () => ({ postMessage: vi.fn() })
    }
    vm.runInNewContext(script, sandbox)
    expect(messageHandlers).toHaveLength(1)
    messageHandlers[0]({ data: { type: 'stats', snapshot } })
    return elements
}

describe('StatsView webview rendering', () => {
    it('renders a non-zero snapshot into the tiles, status bars and top hosts', () => {
        const client = makeClient()
        const view = makeWebviewView()
        const stats = new StatsView(
            client,
            { onDidChangeSelection: () => ({ dispose() {} }) } as any,
            async () => []
        )
        void stats.resolveWebviewView(view, {} as any, {} as any)
        const html = view.webview.html as string
        const script = extractScript(html)

        const elements = runScript(script, {
            scope: { kind: 'all' },
            running: true,
            duration: 65000,
            requests: 7,
            inflight: 2,
            errors: 1,
            sent: 1500,
            received: 9000,
            status: { '2xx': 6, '3xx': 0, '4xx': 1, '5xx': 0 },
            hosts: [{ host: 'example.com', requests: 7 }]
        })

        expect(elements.get('req')!.textContent).toBe('7')
        expect(elements.get('inflight')!.textContent).toBe('2')
        expect(elements.get('errors')!.textContent).toBe('1')
        expect(elements.get('sent')!.textContent).toBe('1.46 KB')
        expect(elements.get('received')!.textContent).toBe('8.79 KB')
        expect(elements.get('elapsed')!.textContent).toBe('01:05')
        expect(elements.get('scope')!.textContent).toBe('All traffic')
        expect(elements.get('n2')!.textContent).toBe('6')
        expect(elements.get('n4')!.textContent).toBe('1')
        expect(elements.get('p2')!.textContent).toBe('86%')
        expect(elements.get('p4')!.textContent).toBe('14%')
        expect(elements.get('hosts')!.textContent).toBe('example.com (7)')
        expect(elements.get('b2')!.style.width).toBe('86%')

        stats.dispose()
    })

    it('formats zero bytes and duration as the static placeholders', () => {
        const client = makeClient()
        const view = makeWebviewView()
        const stats = new StatsView(
            client,
            { onDidChangeSelection: () => ({ dispose() {} }) } as any,
            async () => []
        )
        void stats.resolveWebviewView(view, {} as any, {} as any)
        const script = extractScript(view.webview.html as string)

        const elements = runScript(script, {
            scope: { kind: 'all' },
            running: false,
            duration: 0,
            requests: 0,
            inflight: 0,
            errors: 0,
            sent: 0,
            received: 0,
            status: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
            hosts: []
        })

        expect(elements.get('req')!.textContent).toBe('0')
        expect(elements.get('sent')!.textContent).toBe('0 B')
        expect(elements.get('received')!.textContent).toBe('0 B')
        expect(elements.get('elapsed')!.textContent).toBe('00:00')
        expect(elements.get('hosts')!.textContent).toBe('—')
        expect(elements.get('b2')!.style.width).toBe('0%')

        stats.dispose()
    })
})
