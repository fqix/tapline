// MCP tools and resources over the capture agent's transaction mirror.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import type { Request, Responses } from '../protocol'
import {
    bytes,
    toCurl,
    toHAR,
    type AgentState,
    type BreakpointEdit,
    type Headers,
    type RequestContext,
    type Rule,
    type Transaction
} from '../../shared/model'
import { contentType, renderTransaction } from '../../utils/format'

type Method = Request['method']

/** What the tools need from the agent: its live transaction map, state and commands. */
export interface TrafficSource {
    transactions: Map<string, Transaction>
    /** Ordered request groups the user sent from the table, newest last. */
    contexts: RequestContext[]
    requestLimit?: number
    /** Whether the user lets MCP clients change rules. */
    ruleChanges?: boolean
    state(): AgentState
    /** The session's live rules, in the order they are applied. */
    rules(): Rule[]
    call<M extends Method>(
        method: M,
        args: Omit<Extract<Request, { method: M }>, 'method'>
    ): Promise<Responses[M]>
}

// Injected by esbuild from package.json; tests run the source and get the fallback.
const VERSION = process.env.TAPLINE_VERSION ?? '0.0.0'
const BODY_LIMIT = 20_000
const DEFAULT_REQUEST_LIMIT = 15

const text = (value: unknown) => ({
    content: [
        {
            type: 'text' as const,
            text: typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        }
    ]
})
const failure = (message: string) => ({ ...text(message), isError: true })

const iso = (ms: number) => new Date(ms).toISOString()

const statusCode = z.number().int().min(100).max(599)
/** An HTTP token (RFC 9110), so an edit cannot break the request line it ends up in. */
const httpMethod = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'Not an HTTP method')
/** Only what the proxy can send; `z.url()` alone also takes mailto:, file: and the like. */
const httpUrl = z
    .string()
    .refine(
        (value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol),
        'Must be an http(s) URL'
    )
const replacement = z.strictObject({
    pattern: z.string().describe('JavaScript regular expression'),
    replacement: z.string()
})
const edit = z.strictObject({
    method: httpMethod.optional().describe('Request only'),
    url: replacement.optional().describe('Request only: replacement over the whole URL'),
    status: statusCode.optional().describe('Response only'),
    headers: z
        .record(z.string(), z.string().nullable())
        .optional()
        .describe('Header values to set; null removes the header'),
    body: z.string().optional().describe('Replace the whole body'),
    bodyReplace: replacement.optional().describe('Replacement over a text body')
})
const selector = {
    name: z.string().optional(),
    // Required here although the settings format allows leaving it out: a forgotten
    // pattern would otherwise block, mock or pause every request of every window.
    url: z
        .string()
        .trim()
        .min(1)
        .describe(
            'Wildcard URL pattern: * matches anything and a pattern without * is a prefix. Pass "*" alone to match every URL'
        ),
    method: z
        .string()
        .optional()
        .describe('Comma-separated HTTP methods; empty matches every method'),
    match: z
        .strictObject({
            headers: z.record(z.string(), z.string()).optional().describe('Request headers'),
            query: z.record(z.string(), z.string()).optional().describe('Query parameters'),
            body: z.string().optional().describe('Text the request body contains')
        })
        .optional()
        .describe(
            'Further conditions, all of which must hold. A header or query value is compared exactly, as a wildcard when it contains *, and an empty value only asks for the name to be present'
        ),
    enabled: z.boolean().optional().describe('Defaults to true for a new rule')
}
/**
 * Rules as the MCP tools accept them: the settings format, minus map-local `file`. The
 * endpoint is unauthenticated, and a file path would let any local client read that file
 * back through a mapped URL.
 */
const ruleInput = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('breakpoint'),
        ...selector,
        request: z.boolean().default(true).describe('Pause before the request is sent'),
        response: z
            .boolean()
            .default(false)
            .describe('Pause before the response reaches the client')
    }),
    z.strictObject({
        kind: z.literal('rewrite'),
        ...selector,
        request: edit.optional(),
        response: edit.optional()
    }),
    z.strictObject({
        kind: z.literal('mapLocal'),
        ...selector,
        body: z.string().describe('Response body served instead of contacting the server'),
        status: statusCode.optional(),
        contentType: z.string().optional().describe('Inferred from the body when omitted')
    }),
    z.strictObject({
        kind: z.literal('mapRemote'),
        ...selector,
        to: z.string().describe('Origin to send the request to, e.g. http://localhost:8080')
    }),
    z.strictObject({ kind: z.literal('block'), ...selector, status: statusCode.optional() }),
    z.strictObject({
        kind: z.literal('throttle'),
        ...selector,
        latencyMs: z.number().int().min(0).optional(),
        kbps: z.number().int().min(1).optional()
    }),
    z.strictObject({
        kind: z.literal('fault'),
        ...selector,
        fault: z
            .enum(['timeout', 'close'])
            .describe(
                'timeout: never answer, the request ends when the client gives up. close: drop the connection without an answer (a 502 over HTTP/3)'
            )
    })
])
type RuleInput = z.infer<typeof ruleInput>

/** Interceptor input schema, mirroring the TypeScript types. */
const interceptorScope = z
    .strictObject({
        url: z.string().optional().describe('Wildcard URL pattern; empty matches every URL'),
        method: z
            .string()
            .optional()
            .describe('Comma-separated HTTP methods; empty matches every method'),
        match: z
            .strictObject({
                headers: z.record(z.string(), z.string()).optional().describe('Request headers'),
                query: z.record(z.string(), z.string()).optional().describe('Query parameters'),
                body: z.string().optional().describe('Text the request body contains')
            })
            .optional()
            .describe('Further conditions, all of which must hold')
    })
    .optional()
    .describe('Scope for the interceptor; empty means global')

const syntheticResponseInput = z.strictObject({
    status: z.number().int().describe('HTTP status code'),
    statusMessage: z.string().optional().describe('Reason phrase; defaults from the status'),
    headers: z.record(z.string(), z.string()).optional().describe('Response headers'),
    body: z.string().optional().describe('Response body')
})

const requestInterceptorInput = z.strictObject({
    id: z.string().describe('Unique identifier for the interceptor'),
    name: z.string().optional().describe('Display name'),
    enabled: z.boolean().optional().describe('Defaults to true'),
    scope: interceptorScope,
    method: z.string().optional().describe('Replace the request method'),
    url: z.string().optional().describe('Replace the request URL'),
    headers: z
        .record(z.string(), z.string().nullable())
        .optional()
        .describe('Headers to set; null removes a header'),
    body: z.string().optional().describe('Replace the request body'),
    respond: syntheticResponseInput
        .optional()
        .describe('Short-circuit: answer with this response without contacting upstream'),
    error: z
        .string()
        .optional()
        .describe('Fail the request with this message (502 unless disconnect)'),
    disconnect: z
        .boolean()
        .optional()
        .describe('With error: drop the client connection, send no answer')
})

const responseInterceptorInput = z.strictObject({
    id: z.string().describe('Unique identifier for the interceptor'),
    name: z.string().optional().describe('Display name'),
    enabled: z.boolean().optional().describe('Defaults to true'),
    scope: interceptorScope,
    status: z.number().int().optional().describe('Replace the response status'),
    statusMessage: z.string().optional().describe('Replace the reason phrase'),
    headers: z
        .record(z.string(), z.string().nullable())
        .optional()
        .describe('Headers to set; null removes a header'),
    body: z.string().optional().describe('Replace the response body'),
    response: syntheticResponseInput
        .optional()
        .describe('Replace the whole upstream response; outer interceptors still see it'),
    error: z
        .string()
        .optional()
        .describe('Fail the response with this message (502 unless disconnect)'),
    disconnect: z
        .boolean()
        .optional()
        .describe('With error: drop the client connection, send no answer')
})

type RequestInterceptorInput = z.infer<typeof requestInterceptorInput>
type ResponseInterceptorInput = z.infer<typeof responseInterceptorInput>

/** Reject what the schema cannot express; the engine would otherwise skip it silently. */
function checkRule(rule: RuleInput) {
    const compiles = (pattern: string) => {
        try {
            new RegExp(pattern)
        } catch (error) {
            throw new Error(`Invalid regular expression ${JSON.stringify(pattern)}: ${error}`)
        }
    }
    const MAX_BODY_LENGTH = 1_000_000
    const checkBody = (body: string | undefined, context: string) => {
        if (body !== undefined && body.length > MAX_BODY_LENGTH) {
            throw new Error(`${context} body exceeds ${MAX_BODY_LENGTH} characters`)
        }
    }
    if (rule.kind === 'breakpoint' && !rule.request && !rule.response)
        throw new Error('A breakpoint must pause the request, the response or both')
    if (rule.kind === 'rewrite') {
        if (!rule.request && !rule.response)
            throw new Error('A rewrite rule needs request or response edits')
        for (const side of [rule.request, rule.response]) {
            if (side?.url) compiles(side.url.pattern)
            if (side?.bodyReplace) compiles(side.bodyReplace.pattern)
            checkBody(side?.body, `${side === rule.request ? 'Request' : 'Response'} rewrite`)
        }
    }
    if (rule.kind === 'mapLocal') {
        checkBody(rule.body, 'mapLocal')
    }
    if (rule.kind === 'mapRemote') {
        const target = URL.canParse(rule.to) ? new URL(rule.to) : undefined
        if (!target || !/^https?:$/.test(target.protocol))
            throw new Error('mapRemote "to" must be an http(s) origin')
    }
    if (rule.kind === 'throttle' && rule.latencyMs === undefined && rule.kbps === undefined)
        throw new Error('A throttle rule needs latencyMs or kbps')
}

const newRuleId = () => `mcp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Compact row for listings: everything but headers, bodies, frames and events. */
function summarize(t: Transaction) {
    return {
        id: t.id,
        time: iso(t.timestamp),
        method: t.method,
        url: t.url,
        status: t.status ?? null,
        state: t.state,
        durationMs: t.state === 'pending' ? null : Math.round(t.duration),
        requestBytes: t.requestBytes,
        responseBytes: t.responseBytes,
        contentType: contentType(t.responseHeaders).split(';')[0] || null,
        protocol: `${t.scheme}${t.httpVersion ? ` HTTP/${t.httpVersion}` : ''}`,
        ...(t.note ? { note: t.note } : {}),
        ...(t.color ? { color: t.color } : {}),
        ...(t.error ? { error: t.error } : {}),
        ...(t.frames.length ? { websocketFrames: t.frames.length } : {}),
        ...(t.events ? { sseEvents: t.events.length } : {}),
        ...(t.grpc
            ? {
                  grpc: `${t.grpc.service}/${t.grpc.method}`,
                  grpcStatus: t.grpc.status ?? null
              }
            : {}),
        ...(t.replayOf ? { replayOf: t.replayOf } : {}),
        ...(t.rules?.length ? { rules: t.rules } : {}),
        ...(t.local ? { answeredLocally: true } : {}),
        ...(t.upstreamUrl ? { sentTo: t.upstreamUrl } : {}),
        ...(t.paused ? { pausedAt: t.paused } : {})
    }
}

function body(value: string, binary: boolean, limit: number) {
    if (binary) {
        const size = Math.floor((value.length * 3) / 4)
        return {
            binary: true,
            size,
            note: `binary body (${bytes(size)}); pass raw=true for base64`
        }
    }
    return value.length > limit
        ? { text: value.slice(0, limit), truncated: true, totalChars: value.length }
        : { text: value }
}

function matchStatus(t: Transaction, status: string) {
    const code = t.status
    if (/^\dxx$/i.test(status))
        return code !== undefined && Math.floor(code / 100) === Number(status[0])
    if (status === 'pending') return t.state === 'pending'
    if (status === 'paused') return Boolean(t.paused)
    if (status === 'error') return t.state === 'error'
    return String(code ?? '') === status
}

const headerText = (h: Headers) =>
    Object.entries(h)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')

export interface SessionSource {
    sessions(): Array<AgentState & { sessionId: string; workspaceName: string }>
    select(sessionId?: string): TrafficSource
}

export function createServer(source: TrafficSource | SessionSource) {
    const scope = new AsyncLocalStorage<TrafficSource>()
    const select = (sessionId?: string) => ('select' in source ? source.select(sessionId) : source)
    const agent = new Proxy({} as TrafficSource, {
        get: (_, property: keyof TrafficSource) => {
            const current = scope.getStore() ?? select()
            const value = current[property]
            return typeof value === 'function' ? value.bind(current) : value
        }
    })
    const server = new McpServer(
        { name: 'tapline', version: VERSION },
        {
            instructions:
                'Tapline captures HTTP(S), HTTP/2, HTTP/3, gRPC, WebSocket and SSE traffic from ' +
                'VS Code terminals and debug sessions. Use list_requests or search to find ' +
                'requests, get_request for headers and bodies, and replay or send to issue ' +
                'requests through the proxy. Bodies are truncated in get_request; use get_body ' +
                'to page through large ones. Requests must be captured while the capture is ' +
                'running (see status / start_capture). Rules change traffic as it passes: ' +
                'list_rules, create_rule, update_rule and delete_rules manage breakpoints, ' +
                'rewrites, mocks, redirects, blocks and throttling. Programmable interceptors ' +
                '(list_interceptors, add_request_interceptor, add_response_interceptor, ' +
                'remove_request_interceptor, remove_response_interceptor, set_interceptors_active) ' +
                'run after rules and can read/modify requests and responses, short-circuit, or fail. ' +
                'All rule and interceptor changes require "Allow MCP rule changes" in the Tapline settings. ' +
                'A request held at a breakpoint shows ' +
                'pausedAt (list_requests status=paused, or the result of send / replay) until ' +
                'resume_request or abort_request. Use list_sessions and specify sessionId when ' +
                'multiple windows are connected. The user can group requests in the table and ' +
                'send them for analysis: get_context lists those groups and returns one as an ' +
                'ordered flow, so treat the steps as a sequence rather than unrelated requests.'
        }
    )

    if ('sessions' in source)
        server.registerTool(
            'list_sessions',
            {
                title: 'Capture sessions',
                description:
                    'List active windows and sessionIds. Select a sessionId for all other tools.',
                annotations: { readOnlyHint: true }
            },
            () => text(source.sessions())
        )

    const ordered = () => [...agent.transactions.values()].sort((a, b) => a.sequence - b.sequence)
    const requestLimit = () => {
        const configured = agent.requestLimit
        return typeof configured === 'number' && Number.isInteger(configured)
            ? Math.max(1, Math.min(500, configured))
            : DEFAULT_REQUEST_LIMIT
    }
    const find = (id: string) => {
        const t = agent.transactions.get(id)
        if (!t) throw new Error(`No captured request with id ${id}`)
        return t
    }
    /** Wrap a handler so a thrown error becomes a readable tool error. */
    const guard =
        <A>(fn: (args: A) => Promise<unknown> | unknown) =>
        async (args: A) => {
            try {
                return await scope.run(
                    select((args as { sessionId?: string })?.sessionId),
                    async () => text(await fn(args))
                )
            } catch (error) {
                return failure(error instanceof Error ? error.message : String(error))
            }
        }

    server.registerTool(
        'status',
        {
            inputSchema: { sessionId: z.string().optional() },
            title: 'Capture status',
            description:
                'Whether Tapline is capturing, on which proxy port, and how many requests are retained.',
            annotations: { readOnlyHint: true }
        },
        guard(() => {
            const s = agent.state()
            const items = ordered()
            return {
                running: s.running,
                recording: s.recording,
                proxy: s.running ? `http://127.0.0.1:${s.port}` : null,
                certificatePath: s.certificatePath,
                requests: items.length,
                pending: items.filter((t) => t.state === 'pending').length,
                paused: items.filter((t) => t.paused).length,
                contexts: agent.contexts.length,
                rules: agent.rules().filter((r) => r.enabled).length,
                ruleChangesAllowed: Boolean(agent.ruleChanges),
                hosts: [...new Set(items.map((t) => t.host))].sort(),
                oldest: items[0] ? iso(items[0].timestamp) : null,
                newest: items.at(-1) ? iso(items.at(-1)!.timestamp) : null
            }
        })
    )

    server.registerTool(
        'list_requests',
        {
            title: 'List captured requests',
            description:
                'Captured requests, newest last, without headers or bodies. Filter by host, method, status (e.g. 404, 5xx, pending, paused, error), a substring of the URL, or a time window. The configured MCP analysis request limit caps results per call (default 15); request a smaller limit if needed.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                host: z.string().optional().describe('Exact host name'),
                method: z.string().optional().describe('HTTP method, case-insensitive'),
                status: z
                    .string()
                    .optional()
                    .describe('Status code, class like 4xx, or pending / paused / error'),
                url: z.string().optional().describe('Case-insensitive substring of the URL'),
                since: z
                    .string()
                    .optional()
                    .describe('ISO timestamp; only requests started at or after it'),
                limit: z
                    .number()
                    .int()
                    .min(1)
                    .max(500)
                    .optional()
                    .describe(
                        'Maximum rows to return, capped by the configured MCP analysis request limit'
                    ),
                offset: z.number().int().min(0).default(0).describe('Skip this many newest rows')
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ host, method, status, url, since, limit, offset }) => {
            const pageLimit = Math.min(limit ?? requestLimit(), requestLimit())
            const after = since ? Date.parse(since) : NaN
            const needle = url?.toLowerCase()
            const all = ordered().filter(
                (t) =>
                    (!host || t.host === host) &&
                    (!method || t.method.toLowerCase() === method.toLowerCase()) &&
                    (!status || matchStatus(t, status)) &&
                    (!needle || t.url.toLowerCase().includes(needle)) &&
                    (Number.isNaN(after) || t.timestamp >= after)
            )
            const end = Math.max(0, all.length - offset)
            const page = all.slice(Math.max(0, end - pageLimit), end)
            return { total: all.length, returned: page.length, requests: page.map(summarize) }
        })
    )

    server.registerTool(
        'get_request',
        {
            title: 'Get a captured request',
            description:
                'Full request and response: headers, bodies (truncated to maxBodyChars), timings, WebSocket frames and SSE events.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                id: z.string(),
                maxBodyChars: z.number().int().min(0).max(1_000_000).default(BODY_LIMIT),
                raw: z
                    .boolean()
                    .default(false)
                    .describe('Return binary bodies as base64 instead of a size note')
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ id, maxBodyChars, raw }) => {
            const t = find(id)
            const bodyOf = (value: string, binary: boolean) =>
                raw && binary ? { base64: value } : body(value, binary, maxBodyChars)
            return {
                ...summarize(t),
                host: t.host,
                path: t.path,
                client: t.client,
                tls: t.tls,
                statusMessage: t.statusMessage,
                timings: t.timings,
                ...(t.grpc ? { grpc: t.grpc } : {}),
                request: {
                    headers: t.requestHeaders,
                    body: bodyOf(t.requestBody, t.requestBinary)
                },
                response: {
                    headers: t.responseHeaders,
                    ...(t.responseTrailers ? { trailers: t.responseTrailers } : {}),
                    body: bodyOf(t.responseBody, t.responseBinary),
                    ...(t.truncated ? { bodyTruncatedByCaptureLimit: true } : {})
                },
                ...(t.frames.length
                    ? {
                          frames: t.frames.slice(-200).map((f) => ({
                              time: iso(f.time),
                              direction: f.direction,
                              ...(f.binary ? { base64: f.data } : { data: f.data })
                          }))
                      }
                    : {}),
                ...(t.events
                    ? {
                          events: t.events.slice(-200).map((e) => ({
                              time: iso(e.time),
                              event: e.event,
                              id: e.lastEventId,
                              data: e.data
                          }))
                      }
                    : {}),
                curl: toCurl(t)
            }
        })
    )

    server.registerTool(
        'get_body',
        {
            title: 'Read part of a body',
            description:
                'A window of a request or response body, for bodies larger than get_request returns.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                id: z.string(),
                side: z.enum(['request', 'response']),
                offset: z.number().int().min(0).default(0),
                length: z.number().int().min(1).max(1_000_000).default(BODY_LIMIT)
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ id, side, offset, length }) => {
            const t = find(id)
            const value = side === 'request' ? t.requestBody : t.responseBody
            const binary = side === 'request' ? t.requestBinary : t.responseBinary
            return {
                encoding: binary ? 'base64' : 'utf8',
                totalChars: value.length,
                offset,
                text: value.slice(offset, offset + length)
            }
        })
    )

    server.registerTool(
        'search',
        {
            title: 'Search captured traffic',
            description:
                'Regular-expression search over URLs, headers and text bodies of captured requests.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                pattern: z.string().describe('JavaScript regular expression, case-insensitive'),
                scope: z.enum(['url', 'headers', 'body', 'all']).default('all'),
                limit: z.number().int().min(1).max(200).default(30)
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ pattern, scope, limit }) => {
            const re = new RegExp(pattern, 'i')
            const hits: unknown[] = []
            for (const t of ordered().reverse()) {
                const fields: [string, string][] = []
                if (scope === 'url' || scope === 'all') fields.push(['url', t.url])
                if (scope === 'headers' || scope === 'all')
                    fields.push(
                        ['requestHeaders', headerText(t.requestHeaders)],
                        ['responseHeaders', headerText(t.responseHeaders)]
                    )
                if (scope === 'body' || scope === 'all') {
                    if (!t.requestBinary) fields.push(['requestBody', t.requestBody])
                    if (!t.responseBinary) fields.push(['responseBody', t.responseBody])
                }
                for (const [field, value] of fields) {
                    const m = re.exec(value)
                    if (!m) continue
                    const start = Math.max(0, m.index - 80)
                    hits.push({
                        ...summarize(t),
                        matchedIn: field,
                        snippet: value.slice(start, m.index + m[0].length + 80)
                    })
                    break
                }
                if (hits.length >= limit) break
            }
            return { returned: hits.length, matches: hits }
        })
    )

    server.registerTool(
        'replay',
        {
            title: 'Replay a request',
            description:
                'Send a captured request again through the proxy and return the new transaction. A request held at a breakpoint comes back with pausedAt; continue it with resume_request.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                id: z.string()
            }
        },
        guard(async ({ id }) => {
            const t = find(id)
            if (t.scheme === 'connect' || t.frames.length || t.status === 101 || t.requestBinary)
                throw new Error('Only HTTP requests with text bodies can be replayed')
            const replayed = await agent.call('compose', {
                request: {
                    url: t.url,
                    method: t.method,
                    headers: t.requestHeaders,
                    body: t.requestBody,
                    replayOf: t.id,
                    returnPaused: true
                }
            })
            return summarize(replayed)
        })
    )

    server.registerTool(
        'send',
        {
            title: 'Send a request',
            description:
                'Issue an HTTP request through the Tapline proxy so it is captured like any other; returns the completed transaction. A request held at a breakpoint comes back with pausedAt and no response yet; continue it with resume_request.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                url: z.string().url(),
                method: z.string().default('GET'),
                headers: z.record(z.string(), z.string()).default({}),
                body: z.string().default('')
            }
        },
        guard(async ({ url, method, headers, body: payload }) => {
            const t = await agent.call('compose', {
                request: {
                    url,
                    method: method.toUpperCase(),
                    headers,
                    body: payload,
                    returnPaused: true
                }
            })
            return {
                ...summarize(t),
                response: {
                    headers: t.responseHeaders,
                    body: body(t.responseBody, t.responseBinary, BODY_LIMIT)
                }
            }
        })
    )

    server.registerTool(
        'start_capture',
        {
            inputSchema: { sessionId: z.string().optional() },
            title: 'Start capture',
            description: 'Start the capture proxy.'
        },
        guard(async () => {
            const s = await agent.call('start', {})
            return { running: s.running, proxy: `http://127.0.0.1:${s.port}` }
        })
    )
    server.registerTool(
        'stop_capture',
        {
            inputSchema: { sessionId: z.string().optional() },
            title: 'Stop capture',
            description: 'Stop the capture proxy.'
        },
        guard(async () => ({ running: (await agent.call('stop', {})).running }))
    )
    server.registerTool(
        'set_recording',
        {
            title: 'Pause or resume recording',
            description: 'Keep the proxy running but pause or resume recording of new requests.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                recording: z.boolean()
            }
        },
        guard(async ({ recording }) => ({
            recording: (await agent.call('record', { value: recording })).recording
        }))
    )
    server.registerTool(
        'clear',
        {
            inputSchema: { sessionId: z.string().optional() },
            title: 'Clear captured requests',
            description: 'Discard every captured request.',
            annotations: { destructiveHint: true }
        },
        guard(async () => {
            await agent.call('clear', {})
            return 'Cleared'
        })
    )
    server.registerTool(
        'delete',
        {
            title: 'Delete captured requests',
            description: 'Discard the given requests.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                ids: z.array(z.string()).min(1)
            },
            annotations: { destructiveHint: true }
        },
        guard(async ({ ids }) => {
            await agent.call('delete', { ids })
            return `Deleted ${ids.length}`
        })
    )

    const sessionId = z
        .string()
        .optional()
        .describe('Window session from list_sessions; required when multiple windows are connected')
    /** Rule changes outlive the conversation and touch every window: the user opts in. */
    const allowRuleChanges = () => {
        if (!agent.ruleChanges)
            throw new Error(
                'Rule changes over MCP are turned off. The user can turn on "Allow MCP rule changes" in Tapline Settings > MCP.'
            )
    }
    const findRule = (id: string) => {
        const rule = agent.rules().find((r) => r.id === id)
        if (!rule) throw new Error(`No rule with id ${id}`)
        return rule
    }

    server.registerTool(
        'list_rules',
        {
            title: 'List rules',
            description:
                'Interception rules in the order they apply. Each request runs every enabled rule whose url, method and match conditions hold; block, mapLocal and fault end it and stop.',
            inputSchema: { sessionId },
            annotations: { readOnlyHint: true }
        },
        guard(() => {
            const rules = agent.rules()
            return { total: rules.length, rules }
        })
    )

    server.registerTool(
        'create_rule',
        {
            title: 'Create a rule',
            description:
                'Add a rule that applies to new requests at once: breakpoint (pause for resume_request / abort_request), rewrite (edit method, URL, status, headers, body), mapLocal (answer with a body), mapRemote (send to another origin), block, throttle, or fault (never answer, or drop the connection). Besides url and method, match narrows a rule by request headers, query parameters and body text. It is saved to the Tapline settings shared by every window, and stays until deleted. Needs "Allow MCP rule changes" in the Tapline settings.',
            inputSchema: { sessionId, rule: ruleInput }
        },
        guard(async ({ rule }) => {
            allowRuleChanges()
            checkRule(rule)
            const created = { ...rule, id: newRuleId(), enabled: rule.enabled ?? true } as Rule
            await agent.call('rules', { change: { action: 'put', rule: created } })
            return created
        })
    )

    server.registerTool(
        'update_rule',
        {
            title: 'Update a rule',
            description:
                'Enable or disable a rule, or replace its definition with a full new one; the rule keeps its id and position.',
            inputSchema: {
                sessionId,
                id: z.string(),
                enabled: z.boolean().optional(),
                rule: ruleInput.optional().describe('Full replacement, as in create_rule')
            }
        },
        guard(async ({ id, enabled, rule }) => {
            allowRuleChanges()
            const existing = findRule(id)
            if (!rule) {
                if (enabled === undefined) throw new Error('Pass enabled, rule or both')
                await agent.call('rules', { change: { action: 'enable', ids: [id], enabled } })
                return { ...existing, enabled }
            }
            checkRule(rule)
            const updated = {
                ...rule,
                id,
                enabled: enabled ?? rule.enabled ?? existing.enabled
            } as Rule
            await agent.call('rules', { change: { action: 'put', rule: updated } })
            return updated
        })
    )

    server.registerTool(
        'delete_rules',
        {
            title: 'Delete rules',
            description: 'Remove the given rules from the Tapline settings.',
            inputSchema: { sessionId, ids: z.array(z.string()).min(1) },
            annotations: { destructiveHint: true }
        },
        guard(async ({ ids }) => {
            allowRuleChanges()
            const unique = [...new Set(ids)]
            for (const id of unique) findRule(id)
            await agent.call('rules', { change: { action: 'remove', ids: unique } })
            return `Deleted ${unique.length}`
        })
    )

    const allowInterceptorChanges = () => {
        if (!agent.ruleChanges)
            throw new Error(
                'Interceptor changes over MCP are turned off. The user can turn on "Allow MCP rule changes" in Tapline Settings > MCP.'
            )
    }

    server.registerTool(
        'list_interceptors',
        {
            title: 'List interceptors',
            description:
                'Programmable interceptors in registration order. Request interceptors run before the request is sent upstream; response interceptors run in reverse order (onion model) before the response reaches the client. They can read and modify requests/responses, short-circuit with a synthetic response, or fail the exchange.',
            inputSchema: { sessionId },
            annotations: { readOnlyHint: true }
        },
        guard(async () => {
            const result = await agent.call('listInterceptors', {})
            return result
        })
    )

    server.registerTool(
        'add_request_interceptor',
        {
            title: 'Add a request interceptor',
            description:
                'Register a request interceptor that runs before the request is forwarded upstream. It can modify the method, URL, headers, and body; return a synthetic response (short-circuit); or fail the request. The interceptor is active immediately and persists until removed or the agent restarts. Needs "Allow MCP rule changes" in the Tapline settings.',
            inputSchema: { sessionId, interceptor: requestInterceptorInput }
        },
        guard(async ({ interceptor }) => {
            allowInterceptorChanges()
            const result = await agent.call('addRequestInterceptor', { interceptor })
            return result
        })
    )

    server.registerTool(
        'add_response_interceptor',
        {
            title: 'Add a response interceptor',
            description:
                'Register a response interceptor that runs after the upstream response is received but before it is returned to the client. Response interceptors run in reverse registration order (onion model). It can modify the status, headers, and body; replace the entire response; or fail the response. The interceptor is active immediately and persists until removed or the agent restarts. Needs "Allow MCP rule changes" in the Tapline settings.',
            inputSchema: { sessionId, interceptor: responseInterceptorInput }
        },
        guard(async ({ interceptor }) => {
            allowInterceptorChanges()
            const result = await agent.call('addResponseInterceptor', { interceptor })
            return result
        })
    )

    server.registerTool(
        'remove_request_interceptor',
        {
            title: 'Remove a request interceptor',
            description: 'Remove a request interceptor by its id.',
            inputSchema: { sessionId, id: z.string() },
            annotations: { destructiveHint: true }
        },
        guard(async ({ id }) => {
            allowInterceptorChanges()
            const result = await agent.call('removeRequestInterceptor', { id })
            return result ? 'Removed' : 'Not found'
        })
    )

    server.registerTool(
        'remove_response_interceptor',
        {
            title: 'Remove a response interceptor',
            description: 'Remove a response interceptor by its id.',
            inputSchema: { sessionId, id: z.string() },
            annotations: { destructiveHint: true }
        },
        guard(async ({ id }) => {
            allowInterceptorChanges()
            const result = await agent.call('removeResponseInterceptor', { id })
            return result ? 'Removed' : 'Not found'
        })
    )

    server.registerTool(
        'set_interceptors_active',
        {
            title: 'Enable or disable all interceptors',
            description:
                'Toggle the entire interceptor chain on or off without removing individual interceptors.',
            inputSchema: { sessionId, active: z.boolean() }
        },
        guard(async ({ active }) => {
            allowInterceptorChanges()
            const result = await agent.call('setInterceptorsActive', { active })
            return { active: result }
        })
    )

    server.registerTool(
        'resume_request',
        {
            title: 'Continue a paused request',
            description:
                'Let a request held at a breakpoint continue, optionally edited. Paused at the request, method, url, headers and body can change; paused at the response, status, headers and body. Returns the transaction once it completes or pauses again (a response breakpoint), or as it stands after waitMs.',
            inputSchema: {
                sessionId,
                id: z.string(),
                method: httpMethod.optional(),
                url: httpUrl.optional(),
                status: statusCode.optional(),
                headers: z
                    .record(z.string(), z.string().nullable())
                    .optional()
                    .describe('Header values to set on the paused message; null removes one'),
                body: z.string().optional().describe('Replacement text body'),
                waitMs: z.number().int().min(0).max(30_000).default(5000)
            }
        },
        guard(async ({ id, method, url, status, headers, body: payload, waitMs }) => {
            const t = find(id)
            const side = t.paused
            if (!side) throw new Error('This request is not paused at a breakpoint')
            if (side === 'response' && (method || url))
                throw new Error('method and url can only change while paused at the request')
            if (side === 'request' && status)
                throw new Error('status can only change while paused at the response')
            if (payload !== undefined && (side === 'request' ? t.requestBinary : t.responseBinary))
                throw new Error('Binary bodies cannot be edited')
            const change: BreakpointEdit = {
                ...(method ? { method } : {}),
                ...(url ? { url } : {}),
                ...(status ? { status } : {}),
                // Sent as edits: the mirror's headers have repeated ones merged into one.
                ...(headers ? { headerEdits: headers } : {}),
                ...(payload !== undefined ? { body: payload } : {})
            }
            await agent.call('resume', { transaction: id, edit: change })
            const deadline = Date.now() + waitMs
            const current = () => agent.transactions.get(id) ?? t
            while (Date.now() < deadline && current().state === 'pending' && !current().paused)
                await sleep(25)
            return summarize(current())
        })
    )

    server.registerTool(
        'abort_request',
        {
            title: 'Abort a paused request',
            description: 'Fail a request held at a breakpoint instead of letting it continue.',
            inputSchema: { sessionId, id: z.string() },
            annotations: { destructiveHint: true }
        },
        guard(async ({ id }) => {
            if (!find(id).paused) throw new Error('This request is not paused at a breakpoint')
            await agent.call('abort', { transaction: id })
            return 'Aborted'
        })
    )

    server.registerTool(
        'get_context',
        {
            title: 'Get a request context group',
            description:
                'Request groups the user selected in the Tapline table and sent for analysis. Each group is an ordered flow whose later steps may depend on earlier ones (e.g. login → cart → checkout); keep that order. Without id, lists the groups; with id, returns every step in order with headers, bodies, notes, colours and cURL.',
            inputSchema: {
                sessionId,
                id: z
                    .string()
                    .optional()
                    .describe('Context id from this tool without an id; omit to list groups'),
                maxBodyChars: z.number().int().min(0).max(1_000_000).default(BODY_LIMIT),
                raw: z
                    .boolean()
                    .default(false)
                    .describe('Return binary bodies as base64 instead of a size note')
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ id, maxBodyChars, raw }) => {
            const contexts = agent.contexts
            if (!id)
                return {
                    total: contexts.length,
                    contexts: contexts.map((c) => ({
                        id: c.id,
                        name: c.name,
                        createdAt: iso(c.createdAt),
                        requests: c.ids.length
                    }))
                }
            const context = contexts.find((c) => c.id === id)
            if (!context) throw new Error(`No request context with id ${id}`)
            const bodyOf = (value: string, binary: boolean) =>
                raw && binary ? { base64: value } : body(value, binary, maxBodyChars)
            return {
                id: context.id,
                name: context.name,
                createdAt: iso(context.createdAt),
                requests: context.ids.length,
                steps: context.ids.map((requestId, index) => {
                    const t = agent.transactions.get(requestId)
                    // A step can be deleted or evicted while the group is still open.
                    if (!t) return { step: index + 1, id: requestId, missing: true }
                    return {
                        step: index + 1,
                        ...summarize(t),
                        host: t.host,
                        path: t.path,
                        request: {
                            headers: t.requestHeaders,
                            body: bodyOf(t.requestBody, t.requestBinary)
                        },
                        response: {
                            headers: t.responseHeaders,
                            body: bodyOf(t.responseBody, t.responseBinary)
                        },
                        curl: toCurl(t)
                    }
                })
            }
        })
    )

    server.registerTool(
        'export_har',
        {
            title: 'Export HAR',
            description:
                'HTTP Archive (HAR 1.2) JSON of completed HTTP requests, optionally limited to the given ids or host.',
            inputSchema: {
                sessionId: z
                    .string()
                    .optional()
                    .describe(
                        'Window session from list_sessions; required when multiple windows are connected'
                    ),
                ids: z.array(z.string()).optional(),
                host: z.string().optional(),
                limit: z.number().int().min(1).max(500).default(100)
            },
            annotations: { readOnlyHint: true }
        },
        guard(({ ids, host, limit }) => {
            const wanted = ids ? new Set(ids) : undefined
            const items = ordered()
                .filter(
                    (t) =>
                        (!wanted || wanted.has(t.id)) &&
                        (!host || t.host === host) &&
                        t.state !== 'pending' &&
                        t.scheme !== 'connect' &&
                        t.status !== 101
                )
                .slice(-limit)
            if (!items.length) throw new Error('Nothing to export')
            return JSON.stringify(toHAR(items, { name: 'Tapline', version: VERSION }))
        })
    )

    server.registerResource(
        'request',
        new ResourceTemplate('tapline://requests/{id}', { list: undefined }),
        {
            title: 'Captured request',
            description: 'A captured request and its response as text',
            mimeType: 'text/plain'
        },
        async (uri, { id }) => {
            return {
                contents: [
                    {
                        uri: uri.href,
                        mimeType: 'text/plain',
                        text: scope.run(
                            select(uri.searchParams.get('sessionId') ?? undefined),
                            () => renderTransaction(find(String(id)))
                        )
                    }
                ]
            }
        }
    )

    if ('sessions' in source)
        server.registerResource(
            'session-request',
            new ResourceTemplate('tapline://sessions/{sessionId}/requests/{id}', {
                list: undefined
            }),
            { title: 'Window captured request', mimeType: 'text/plain' },
            async (uri, { sessionId, id }) => ({
                contents: [
                    {
                        uri: uri.href,
                        mimeType: 'text/plain',
                        text: scope.run(select(String(sessionId)), () =>
                            renderTransaction(find(String(id)))
                        )
                    }
                ]
            })
        )

    return server
}
