import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer, type TrafficSource } from '../../agent/mcp/server'
import {
    applyRuleChange,
    type AgentState,
    type RequestContext,
    type Rule,
    type Transaction
} from '../../shared/model'

const make = (sequence: number, url: string, extra: Partial<Transaction> = {}): Transaction => {
    const u = new URL(url)
    return {
        id: `t${sequence}`,
        sequence,
        timestamp: 1_700_000_000_000 + sequence * 1000,
        method: 'GET',
        url,
        host: u.hostname,
        path: u.pathname + u.search,
        scheme: u.protocol.replace(':', ''),
        client: '127.0.0.1:1',
        state: 'completed',
        status: 200,
        requestHeaders: { Accept: '*/*' },
        responseHeaders: { 'Content-Type': 'application/json' },
        requestBody: '',
        responseBody: '{"ok":true}',
        requestBinary: false,
        responseBinary: false,
        requestBytes: 100,
        responseBytes: 11,
        truncated: false,
        duration: 12,
        tls: u.protocol === 'https:',
        frames: [],
        ...extra
    }
}

/** Stand-in for the socket-backed connection: a fixed mirror plus recorded calls. */
function fakeAgent(
    items: Transaction[],
    requestLimit?: number,
    initialRules: Rule[] = [],
    ruleChanges = true,
    contexts: RequestContext[] = []
) {
    const calls: unknown[] = []
    let rules = initialRules
    const state: AgentState = {
        running: true,
        recording: true,
        port: 3606,
        certificatePath: '/ca.pem',
        truststorePath: '',
        clients: 1,
        pid: 1
    }
    const agent = {
        transactions: new Map(items.map((t) => [t.id, t])),
        contexts,
        ...(requestLimit === undefined ? {} : { requestLimit }),
        ruleChanges,
        state: () => state,
        rules: () => rules,
        call: async (method: string, args: Record<string, unknown>) => {
            calls.push({ method, ...args })
            if (method === 'rules')
                return (rules = applyRuleChange(
                    rules,
                    args.change as Parameters<typeof applyRuleChange>[1]
                ))
            if (method === 'resume' || method === 'abort') {
                // The engine clears the hold and lets the exchange finish.
                const t = agent.transactions.get(args.transaction as string)!
                t.paused = undefined
                t.state = method === 'abort' ? 'error' : 'completed'
            }
            if (method === 'compose') {
                const request = args.request as { url: string; method: string; replayOf?: string }
                return make(99, request.url, {
                    method: request.method,
                    replayOf: request.replayOf,
                    responseBody: 'replayed'
                })
            }
            if (method === 'stop') return { ...state, running: false }
            return state
        }
    }
    return { agent: agent as unknown as TrafficSource, calls }
}

async function connect(agent: TrafficSource) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    const server = createServer(agent)
    await server.connect(serverSide)
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(clientSide)
    const tool = async (name: string, args: Record<string, unknown> = {}) => {
        const result = (await client.callTool({ name, arguments: args })) as {
            content: { type: string; text: string }[]
            isError?: boolean
        }
        const text = result.content[0].text
        try {
            return { ...result, data: JSON.parse(text) }
        } catch {
            return { ...result, data: text }
        }
    }
    return { client, tool }
}

const items = [
    make(1, 'https://api.example.com/v1/users?page=1'),
    make(2, 'https://api.example.com/v1/users/42', {
        method: 'POST',
        status: 404,
        requestBody: '{"name":"x"}',
        responseBody: '{"error":"missing user 42"}'
    }),
    make(3, 'https://cdn.example.com/app.js', { state: 'pending', status: undefined }),
    make(4, 'https://api.example.com/big', {
        responseBody: 'a'.repeat(50_000),
        responseBytes: 50_000
    }),
    make(5, 'wss://ws.example.com/socket', {
        status: 101,
        frames: [{ id: 'f', time: 0, direction: 'send', binary: false, data: 'hi' }]
    })
]

describe('MCP server', () => {
    it('lists tools and reports status', async () => {
        const { agent } = fakeAgent(items)
        const { client, tool } = await connect(agent)
        const names = (await client.listTools()).tools.map((t) => t.name).sort()
        expect(names).toEqual([
            'abort_request',
            'add_request_interceptor',
            'add_response_interceptor',
            'clear',
            'create_rule',
            'delete',
            'delete_rules',
            'export_har',
            'get_body',
            'get_context',
            'get_request',
            'list_interceptors',
            'list_requests',
            'list_rules',
            'remove_request_interceptor',
            'remove_response_interceptor',
            'replay',
            'resume_request',
            'search',
            'send',
            'set_interceptors_active',
            'set_recording',
            'start_capture',
            'status',
            'stop_capture',
            'update_rule'
        ])
        const status = await tool('status')
        expect(status.data).toMatchObject({
            running: true,
            proxy: 'http://127.0.0.1:3606',
            requests: 5,
            pending: 1,
            hosts: ['api.example.com', 'cdn.example.com', 'ws.example.com']
        })
    })

    it('filters and pages listings', async () => {
        const { tool } = await connect(fakeAgent(items).agent)
        expect(
            (await tool('list_requests', { status: '4xx' })).data.requests.map((r: any) => r.id)
        ).toEqual(['t2'])
        expect(
            (await tool('list_requests', { status: 'pending' })).data.requests.map((r: any) => r.id)
        ).toEqual(['t3'])
        expect(
            (await tool('list_requests', { host: 'api.example.com', url: 'users' })).data.total
        ).toBe(2)
        const page = await tool('list_requests', { limit: 2, offset: 1 })
        expect(page.data.requests.map((r: any) => r.id)).toEqual(['t3', 't4'])
        expect(page.data.requests[0]).not.toHaveProperty('request')
    })

    it('caps MCP request listings at the configured analysis limit', async () => {
        const requests = Array.from({ length: 20 }, (_, index) =>
            make(index + 1, `https://api.example.com/${index + 1}`)
        )
        const { tool } = await connect(fakeAgent(requests, 3).agent)
        const result = await tool('list_requests', { limit: 20 })
        expect(result.data).toMatchObject({ total: 20, returned: 3 })
        expect(result.data.requests.map((request: { id: string }) => request.id)).toEqual([
            't18',
            't19',
            't20'
        ])
    })

    it('defaults MCP request listings to the newest 15 requests', async () => {
        const requests = Array.from({ length: 20 }, (_, index) =>
            make(index + 1, `https://api.example.com/${index + 1}`)
        )
        const { tool } = await connect(fakeAgent(requests).agent)
        const result = await tool('list_requests')
        expect(result.data.returned).toBe(15)
        expect(result.data.requests[0].id).toBe('t6')
        expect(result.data.requests.at(-1).id).toBe('t20')
    })

    it('returns full requests with truncated bodies and pages bodies', async () => {
        const { tool } = await connect(fakeAgent(items).agent)
        const full = await tool('get_request', { id: 't2' })
        expect(full.data.request.headers).toEqual({ Accept: '*/*' })
        expect(full.data.response.body).toEqual({ text: '{"error":"missing user 42"}' })
        expect(full.data.curl).toContain('--data-raw \'{"name":"x"}\'')
        const big = await tool('get_request', { id: 't4', maxBodyChars: 100 })
        expect(big.data.response.body).toMatchObject({ truncated: true, totalChars: 50_000 })
        expect(big.data.response.body.text).toHaveLength(100)
        const window = await tool('get_body', {
            id: 't4',
            side: 'response',
            offset: 49_990,
            length: 100
        })
        expect(window.data.text).toHaveLength(10)
        const missing = await tool('get_request', { id: 'nope' })
        expect(missing.isError).toBe(true)
    })

    it('returns a request group as an ordered flow with annotations', async () => {
        const login = make(10, 'https://shop.example.com/login', {
            method: 'POST',
            note: 'gets the session cookie',
            color: 'red'
        })
        const checkout = make(11, 'https://shop.example.com/checkout', { method: 'POST' })
        const { tool } = await connect(
            fakeAgent([login, checkout], undefined, [], true, [
                {
                    id: 'ctx1',
                    name: 'Checkout flow',
                    createdAt: 1_700_000_100_000,
                    ids: ['t10', 't11']
                }
            ]).agent
        )
        const list = await tool('get_context')
        expect(list.data).toEqual({
            total: 1,
            contexts: [
                {
                    id: 'ctx1',
                    name: 'Checkout flow',
                    createdAt: '2023-11-14T22:15:00.000Z',
                    requests: 2
                }
            ]
        })
        const flow = await tool('get_context', { id: 'ctx1' })
        expect(flow.data.steps.map((step: { id: string }) => step.id)).toEqual(['t10', 't11'])
        expect(flow.data.steps[0]).toMatchObject({
            step: 1,
            method: 'POST',
            note: 'gets the session cookie',
            color: 'red'
        })
        expect(flow.data.steps[1].step).toBe(2)
        expect((await tool('get_context', { id: 'nope' })).isError).toBe(true)
    })

    it('searches urls, headers and bodies', async () => {
        const { tool } = await connect(fakeAgent(items).agent)
        const hits = await tool('search', { pattern: 'missing user \\d+', scope: 'body' })
        expect(hits.data.matches).toHaveLength(1)
        expect(hits.data.matches[0]).toMatchObject({ id: 't2', matchedIn: 'responseBody' })
        expect(
            (await tool('search', { pattern: 'app\\.js', scope: 'headers' })).data.returned
        ).toBe(0)
        expect((await tool('search', { pattern: 'app\\.js' })).data.returned).toBe(1)
    })

    it('replays, sends and controls capture through the agent', async () => {
        const { agent, calls } = fakeAgent(items)
        const { tool } = await connect(agent)
        const replayed = await tool('replay', { id: 't2' })
        expect(replayed.data).toMatchObject({ id: 't99', method: 'POST', replayOf: 't2' })
        expect(calls[0]).toMatchObject({
            method: 'compose',
            request: { replayOf: 't2', body: '{"name":"x"}' }
        })
        expect((await tool('replay', { id: 't5' })).isError).toBe(true)
        const sent = await tool('send', { url: 'https://api.example.com/ping', method: 'post' })
        expect(sent.data.response.body).toEqual({ text: 'replayed' })
        expect(calls.at(-1)).toMatchObject({ method: 'compose', request: { method: 'POST' } })
        expect((await tool('stop_capture')).data).toEqual({ running: false })
        await tool('set_recording', { recording: false })
        await tool('delete', { ids: ['t1'] })
        await tool('clear')
        expect(calls.slice(-4).map((c: any) => c.method)).toEqual([
            'stop',
            'record',
            'delete',
            'clear'
        ])
    })

    it('exports HAR for completed HTTP requests', async () => {
        const { tool } = await connect(fakeAgent(items).agent)
        const har = await tool('export_har', { host: 'api.example.com' })
        expect(har.data.log.entries.map((e: any) => e.request.url)).toEqual([
            'https://api.example.com/v1/users?page=1',
            'https://api.example.com/v1/users/42',
            'https://api.example.com/big'
        ])
        expect((await tool('export_har', { host: 'cdn.example.com' })).isError).toBe(true)
    })

    it('creates, updates and deletes rules through the agent', async () => {
        const existing: Rule = { id: 'r1', enabled: false, kind: 'block', url: '*://ads.*' }
        const { agent, calls } = fakeAgent(items, undefined, [existing])
        const { tool } = await connect(agent)

        const created = await tool('create_rule', {
            rule: { kind: 'breakpoint', url: 'https://api.example.com/v1/*', method: 'POST' }
        })
        expect(created.data).toMatchObject({
            kind: 'breakpoint',
            enabled: true,
            request: true,
            response: false
        })
        const id: string = created.data.id
        expect(id).toMatch(/^mcp/)
        expect(calls.at(-1)).toMatchObject({ method: 'rules', change: { action: 'put' } })
        expect((await tool('list_rules')).data).toMatchObject({
            total: 2,
            rules: [{ id: 'r1' }, { id }]
        })
        expect((await tool('status')).data.rules).toBe(1)

        // Toggling keeps the definition; a replacement keeps the id, position and state.
        expect((await tool('update_rule', { id: 'r1', enabled: true })).data).toEqual({
            ...existing,
            enabled: true
        })
        const replaced = await tool('update_rule', {
            id: 'r1',
            rule: { kind: 'mapLocal', url: '*/flags', body: '{"beta":true}', status: 200 }
        })
        expect(replaced.data).toEqual({
            id: 'r1',
            enabled: true,
            kind: 'mapLocal',
            url: '*/flags',
            body: '{"beta":true}',
            status: 200
        })
        expect(agent.rules().map((r) => r.id)).toEqual(['r1', id])

        expect((await tool('update_rule', { id: 'r1' })).isError).toBe(true)
        expect((await tool('update_rule', { id: 'missing', enabled: false })).isError).toBe(true)
        expect((await tool('delete_rules', { ids: [id, 'missing'] })).isError).toBe(true)
        expect(agent.rules()).toHaveLength(2)
        expect((await tool('delete_rules', { ids: [id, id] })).data).toBe('Deleted 1')
        expect(calls.at(-1)).toMatchObject({ change: { action: 'remove', ids: [id] } })
        expect(agent.rules().map((r) => r.id)).toEqual(['r1'])
    })

    it('leaves rules alone until the user allows MCP rule changes', async () => {
        const existing: Rule = { id: 'r1', enabled: true, kind: 'block', url: '*://ads.*' }
        const { agent, calls } = fakeAgent(items, undefined, [existing], false)
        const { tool } = await connect(agent)
        expect((await tool('status')).data.ruleChangesAllowed).toBe(false)
        expect((await tool('list_rules')).data.rules).toEqual([existing])
        const refused = [
            await tool('create_rule', { rule: { kind: 'block', url: '*' } }),
            await tool('update_rule', { id: 'r1', enabled: false }),
            await tool('delete_rules', { ids: ['r1'] })
        ]
        for (const result of refused) {
            expect(result.isError).toBe(true)
            expect(result.data).toContain('Allow MCP rule changes')
        }
        expect(calls).toEqual([])
        expect(agent.rules()).toEqual([existing])
    })

    it('registers interceptors over MCP only when rule changes are allowed', async () => {
        const { agent, calls } = fakeAgent(items)
        const { tool } = await connect(agent)
        await tool('add_request_interceptor', {
            interceptor: {
                id: 'mock',
                scope: { url: '*/mock' },
                respond: { status: 200, body: 'synthetic' }
            }
        })
        expect(calls.at(-1)).toMatchObject({
            method: 'addRequestInterceptor',
            interceptor: { id: 'mock', respond: { status: 200, body: 'synthetic' } }
        })
        await tool('set_interceptors_active', { active: false })
        expect(calls.at(-1)).toMatchObject({ method: 'setInterceptorsActive', active: false })
        const refused = await connect(fakeAgent(items, undefined, [], false).agent)
        const result = await refused.tool('add_response_interceptor', {
            interceptor: { id: 'x', error: 'no' }
        })
        expect(result.isError).toBe(true)
        expect(result.data).toContain('Allow MCP rule changes')
    })

    it('returns a sent or replayed request that a breakpoint holds', async () => {
        const { agent, calls } = fakeAgent(items)
        const compose = agent.call.bind(agent)
        agent.call = (async (method: string, args: any) => {
            const t = (await compose(method as never, args)) as Transaction
            return method === 'compose' ? { ...t, state: 'pending', paused: 'request' } : t
        }) as typeof agent.call
        const { tool } = await connect(agent)
        const sent = await tool('send', { url: 'https://api.example.com/v1/orders' })
        expect(sent.data).toMatchObject({ state: 'pending', pausedAt: 'request' })
        expect((await tool('replay', { id: 't1' })).data.pausedAt).toBe('request')
        expect(calls.map((c: any) => c.request.returnPaused)).toEqual([true, true])
    })

    it('accepts match conditions and fault rules', async () => {
        const { agent } = fakeAgent(items)
        const { tool } = await connect(agent)
        const narrowed = await tool('create_rule', {
            rule: {
                kind: 'block',
                url: '*/orders*',
                match: { headers: { 'x-env': 'staging' }, query: { dry: '' }, body: '"qty":0' }
            }
        })
        expect(narrowed.data.match).toEqual({
            headers: { 'x-env': 'staging' },
            query: { dry: '' },
            body: '"qty":0'
        })
        const fault = await tool('create_rule', {
            rule: { kind: 'fault', url: '*/flaky*', fault: 'close' }
        })
        expect(fault.data).toMatchObject({ kind: 'fault', fault: 'close', enabled: true })
        expect(agent.rules()).toHaveLength(2)
        for (const rule of [
            { kind: 'fault', url: '*' },
            { kind: 'fault', url: '*', fault: 'reset' },
            { kind: 'block', url: '*', match: { cookies: { a: 'b' } } },
            { kind: 'block', url: '*', match: { headers: { 'x-env': 1 } } }
        ])
            expect((await tool('create_rule', { rule })).isError, JSON.stringify(rule)).toBe(true)
        expect(agent.rules()).toHaveLength(2)
    })

    it('rejects rules the engine would ignore or that read local files', async () => {
        const { agent, calls } = fakeAgent(items)
        const { tool } = await connect(agent)
        const invalid = [
            { kind: 'mapLocal', url: '*', file: '/etc/passwd' },
            { kind: 'mapLocal', url: '*', body: 'x', file: '/etc/passwd' },
            { kind: 'breakpoint', url: '*', request: false, response: false },
            { kind: 'rewrite', url: '*' },
            {
                kind: 'rewrite',
                url: '*',
                request: { bodyReplace: { pattern: '(', replacement: '' } }
            },
            { kind: 'mapRemote', url: '*', to: 'localhost:8080' },
            { kind: 'mapRemote', url: '*', to: 'file:///tmp' },
            { kind: 'throttle', url: '*' },
            { kind: 'block', url: '*', status: 42 },
            { kind: 'rewrite', url: '*', request: { method: 'GET\r\nX-Injected: 1' } },
            // A forgotten pattern must not turn into a rule for all traffic.
            { kind: 'block' },
            { kind: 'breakpoint', url: '  ' }
        ]
        for (const rule of invalid)
            expect((await tool('create_rule', { rule })).isError, JSON.stringify(rule)).toBe(true)
        expect(calls).toEqual([])
        expect(agent.rules()).toEqual([])
    })

    it('resumes and aborts requests held at a breakpoint', async () => {
        const held = () => [
            make(1, 'https://api.example.com/v1/orders', {
                method: 'POST',
                state: 'pending',
                status: undefined,
                paused: 'request',
                requestHeaders: { Accept: '*/*', authorization: 'Bearer old' },
                requestBody: '{"qty":1}'
            }),
            make(2, 'https://api.example.com/v1/orders/7', {
                state: 'pending',
                paused: 'response'
            }),
            make(3, 'https://api.example.com/v1/ping')
        ]
        const { agent, calls } = fakeAgent(held())
        const { tool } = await connect(agent)
        expect((await tool('status')).data.paused).toBe(2)
        const paused = await tool('list_requests', { status: 'paused' })
        expect(paused.data.requests.map((r: any) => [r.id, r.pausedAt])).toEqual([
            ['t1', 'request'],
            ['t2', 'response']
        ])

        // Edits that do not belong to the paused side never reach the agent.
        expect((await tool('resume_request', { id: 't1', status: 500 })).isError).toBe(true)
        expect((await tool('resume_request', { id: 't2', method: 'PUT' })).isError).toBe(true)
        expect((await tool('resume_request', { id: 't3' })).isError).toBe(true)
        expect((await tool('abort_request', { id: 't3' })).isError).toBe(true)
        // Nor do edits the proxy could not send: the request stays held for another try.
        for (const edit of [
            { url: 'mailto:x@example.com' },
            { url: 'file:///etc/passwd' },
            { url: '/v2/orders' },
            { method: 'GET /admin' }
        ])
            expect((await tool('resume_request', { id: 't1', ...edit })).isError).toBe(true)
        expect(calls).toEqual([])

        const resumed = await tool('resume_request', {
            id: 't1',
            url: 'https://api.example.com/v2/orders',
            headers: { Authorization: 'Bearer new', accept: null, 'X-Debug': '1' },
            body: '{"qty":2}'
        })
        expect(resumed.data).toMatchObject({ id: 't1', state: 'completed' })
        expect(resumed.data.pausedAt).toBeUndefined()
        expect(calls.at(-1)).toEqual({
            method: 'resume',
            transaction: 't1',
            edit: {
                url: 'https://api.example.com/v2/orders',
                headerEdits: { Authorization: 'Bearer new', accept: null, 'X-Debug': '1' },
                body: '{"qty":2}'
            }
        })

        await tool('resume_request', { id: 't2', status: 503 })
        expect(calls.at(-1)).toEqual({ method: 'resume', transaction: 't2', edit: { status: 503 } })

        const again = fakeAgent(held())
        const other = await connect(again.agent)
        expect((await other.tool('abort_request', { id: 't2' })).data).toBe('Aborted')
        expect(again.calls).toEqual([{ method: 'abort', transaction: 't2' }])
    })

    it('returns a still-pending request once waitMs runs out', async () => {
        const { agent } = fakeAgent([
            make(1, 'https://api.example.com/slow', { state: 'pending', paused: 'request' })
        ])
        const call = agent.call.bind(agent)
        agent.call = (async (method: string, args: any) => {
            if (method !== 'resume') return call(method as never, args)
            agent.transactions.get(args.transaction)!.paused = undefined
        }) as typeof agent.call
        const { tool } = await connect(agent)
        const started = Date.now()
        const result = await tool('resume_request', { id: 't1', waitMs: 100 })
        expect(result.data).toMatchObject({ id: 't1', state: 'pending' })
        expect(Date.now() - started).toBeGreaterThanOrEqual(90)
    })

    it('serves a request as a text resource', async () => {
        const { client } = await connect(fakeAgent(items).agent)
        const result = await client.readResource({ uri: 'tapline://requests/t2' })
        expect((result.contents[0] as { text: string }).text).toContain(
            'POST https://api.example.com/v1/users/42'
        )
    })
})
