// Data contract shared by the agent, the extension and tests. Browser-safe: no node imports.

export type Headers = Record<string, string>

export interface Frame {
    id: string
    time: number
    direction: 'send' | 'receive'
    binary: boolean
    /** UTF-8 text, or base64 when `binary`. */
    data: string
    /** Original payload size, before the capture limit is applied. */
    size?: number
    truncated?: boolean
    /** Captured message resent on this connection. */
    replayOf?: string
}

export interface ServerEvent {
    id: string
    time: number
    event: string
    data: string
    lastEventId: string
    retry?: number
}

export interface Timings {
    dns?: number
    connect?: number
    tls?: number
    send?: number
    wait?: number
    receive?: number
}

export type TransactionState = 'pending' | 'completed' | 'error'

export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export interface TrafficFinding {
    severity: FindingSeverity
    title: string
    evidence?: string
}

export interface TrafficAnalysis {
    summary: string
    findings: TrafficFinding[]
}

/** One length-prefixed gRPC message, decoded with the schema when one matched. */
export interface GrpcMessage {
    index: number
    size: number
    compressed: boolean
    /** Fully qualified protobuf type when decoded from a schema. */
    type?: string
    /** Decoded fields: names from the schema, or field numbers without one. */
    body?: unknown
    error?: string
}

export interface GrpcInfo {
    service: string
    method: string
    /** gRPC-Web (trailers travel in the body). */
    web: boolean
    encoding?: string
    requestType?: string
    responseType?: string
    request: GrpcMessage[]
    response: GrpcMessage[]
    /** From `grpc-status` in the trailers (or headers for trailers-only responses). */
    status?: number
    statusMessage?: string
}

export const grpcStatusNames = [
    'OK',
    'CANCELLED',
    'UNKNOWN',
    'INVALID_ARGUMENT',
    'DEADLINE_EXCEEDED',
    'NOT_FOUND',
    'ALREADY_EXISTS',
    'PERMISSION_DENIED',
    'RESOURCE_EXHAUSTED',
    'FAILED_PRECONDITION',
    'ABORTED',
    'OUT_OF_RANGE',
    'UNIMPLEMENTED',
    'INTERNAL',
    'UNAVAILABLE',
    'DATA_LOSS',
    'UNAUTHENTICATED'
]
export const grpcStatusName = (code: number) => grpcStatusNames[code] ?? String(code)

/** Highlight colours a request can carry; the palette is fixed so filters stay simple. */
export const highlightColors = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const
export type HighlightColor = (typeof highlightColors)[number]

export interface Transaction {
    /** Session-scoped annotations shared by every window. */
    note?: string
    /** Highlight chosen from the request list's context menu. */
    color?: HighlightColor
    id: string
    sequence: number
    timestamp: number
    method: string
    url: string
    host: string
    path: string
    /** http, https, ws, wss or connect */
    scheme: string
    httpVersion?: string
    client: string
    state: TransactionState
    status?: number
    statusMessage?: string
    requestHeaders: Headers
    responseHeaders: Headers
    responseTrailers?: Headers
    requestBody: string
    responseBody: string
    /** Bodies are base64 when the bytes are not valid UTF-8. */
    requestBinary: boolean
    responseBinary: boolean
    requestBytes: number
    responseBytes: number
    /** Retained bytes were capped; the traffic itself was forwarded in full. */
    truncated: boolean
    duration: number
    timings?: Timings
    tls: boolean
    error?: string
    frames: Frame[]
    framesTruncated?: boolean
    /** Present for text/event-stream responses, including streams awaiting their first event. */
    events?: ServerEvent[]
    eventsTruncated?: boolean
    /** Present for gRPC and gRPC-Web calls; messages decoded from the retained bodies. */
    grpc?: GrpcInfo
    replayOf?: string
    /** Set while a breakpoint holds the request or the response; cleared when it continues. */
    paused?: RulePhase
    /** Names of the rules that acted on this transaction, in the order they applied. */
    rules?: string[]
    /** Interceptor that last modified, short-circuited or failed this exchange. */
    interceptedBy?: string
    /** Interceptor failure; unlike `local`, the client received a readable error. */
    interceptorError?: string
    /** The response was produced by Tapline (map local, block) instead of the server. */
    local?: boolean
    /** Where the request was actually sent when a rule changed its URL. */
    upstreamUrl?: string
    /** Content-Encoding the retained response body was decoded from. */
    responseEncoding?: string
    /** Upstream endpoint (`ip:port`) the response came from, or the tunnel target. */
    serverAddress?: string
    /** Session this transaction belongs to, for session-scoped header replacement. */
    session?: string
    /** WAF detection record, populated by the security detector. */
    waf?: WafRecord
    /** Security module findings attached to this transaction. */
    securityFindings?: TrafficFinding[]
}

/** WAF vendor fingerprinted passively (or confirmed actively via OOB callback). */
export type WafVendor = 'cloudflare' | 'aws' | 'akamai' | 'azure' | 'sucuri' | 'f5' | 'imperva'

/** WAF detection record attached to a transaction. */
export interface WafRecord {
    vendor: WafVendor
    confidence: 'high' | 'medium' | 'low'
    evidence: string[]
    probe: 'passive' | 'active'
    /** OOB interaction id this probe is tied to, when a callback confirms the bypass. */
    oobInteractionId?: string
}

/**
 * An ordered selection of requests the user grouped as one flow and handed to the MCP
 * endpoint. Order is capture order: POST /login → POST /checkout → GET /orders.
 */
export interface RequestContext {
    id: string
    name: string
    createdAt: number
    /** Transaction ids, in the order the agent stored them. */
    ids: string[]
}

/** A named set of headers applied to matching captured (and replayed) requests. */
export type SessionPrivilege = 'high' | 'low' | 'none'

/** Credentials captured from one request, reused via the session's applied `headers`. */
export interface SessionCredentials {
    /** Auth headers (Authorization, X-Api-Key, ...), excluding Cookie. */
    headers: Headers
    /** Parsed `Cookie` request header, by cookie name. */
    cookies: Record<string, string>
    /** Auth-looking query parameters (token, access_token, ...), by name. */
    queryParams: Record<string, string>
}

export interface Session {
    id: string
    name: string
    /** Host patterns (`*` wildcard, `!` exclusion) the session applies to. Empty matches all. */
    hostPatterns: string[]
    /** Headers merged into requests belonging to this session (e.g. Authorization). */
    headers: Headers
    enabled: boolean
    /** Privilege level for authorization testing matrix: high, low, or none (unauthenticated). */
    privilege?: SessionPrivilege
    /** Set for sessions derived from a captured request instead of typed by hand. */
    credentials?: SessionCredentials
    /** Transaction this session was derived from. */
    requestOriginalId?: string
    /** Timestamp of the originating request. */
    timestamp?: number
    /** Method of the originating request. */
    method?: string
    /** Host of the originating request. */
    host?: string
}

/** A captured request sent to the Sessions tree with "Send to Sessions". */
export interface SessionEntry {
    id: string
    host: string
    /** Per-host incremental nick: `#1`, `#2`, ... */
    label: string
    /** Reference to the original captured transaction this entry points back to. */
    transactionId: string
}

/** The next per-host `#n` entry for a transaction sent to Sessions. */
export function nextSessionEntry(
    entries: readonly SessionEntry[],
    t: Pick<Transaction, 'id' | 'host'>
): SessionEntry {
    // Idempotent: sending the same request again must not duplicate its entry.
    const existing = entries.find((e) => e.transactionId === t.id)
    if (existing) return existing
    // Max existing #n + 1, so removing an entry cannot reuse a surviving entry's label.
    const next =
        entries
            .filter((e) => e.host === t.host)
            .reduce((max, e) => Math.max(max, Number(e.label.replace('#', '')) || 0), 0) + 1
    const label = `#${next}`
    return { id: `${t.host}${label}`, host: t.host, label, transactionId: t.id }
}

/** Metadata of a locally stored project. */
export interface ProjectMeta {
    id: string
    name: string
    createdAt: number
    updatedAt: number
}

/** The four editable sets that make up a project snapshot on disk. */
export interface ProjectData {
    /** Target hosts/extensions (tapline.targets). */
    targets: string[]
    /** Hosts observed in captured traffic; derived, not an independent source of truth. */
    hosts: string[]
    /** Session definitions (tapline.sessions). */
    sessions: Session[]
    /** Captured transactions (requests). */
    requests: Transaction[]
}

/** A project stored under globalStorageUri/projects/<id>. */
export interface Project {
    meta: ProjectMeta
    data: ProjectData
}

export function emptyProjectData(): ProjectData {
    return { targets: [], hosts: [], sessions: [], requests: [] }
}

const AUTH_NAME =
    /authorization|proxy-authorization|token|api[-_]?key|auth|session|jwt|secret|signature|credential|cookie/i

/** Whether a header, cookie or query-parameter name carries an auth method (bearer/JWT, API key, ...). */
export function isAuthName(name: string): boolean {
    const n = name.toLowerCase()
    return AUTH_NAME.test(n) || n === 'sid' || n.endsWith('.sid') || n.endsWith('sessid')
}

export function parseCookies(header: string): Record<string, string> {
    const cookies: Record<string, string> = {}
    for (const part of header.split(';')) {
        const at = part.indexOf('=')
        if (at <= 0) continue
        const name = part.slice(0, at).trim()
        if (name) cookies[name] = part.slice(at + 1).trim()
    }
    return cookies
}

export function formatCookies(cookies: Record<string, string>): string {
    return Object.entries(cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join('; ')
}

export interface SessionAuth {
    headers: Headers
    cookies: Record<string, string>
    queryParams: Record<string, string>
}

/** The auth-only view of a session: tokens/keys/cookies travel, other headers never do. */
export function sessionAuth(session: Session): SessionAuth {
    const auth: SessionAuth = { headers: {}, cookies: {}, queryParams: {} }
    const fromHeaders = (headers: Headers) => {
        for (const [name, value] of Object.entries(headers)) {
            if (name.toLowerCase() === 'cookie') {
                for (const [cookie, cookieValue] of Object.entries(parseCookies(value)))
                    if (isAuthName(cookie)) auth.cookies[cookie] = cookieValue
            } else if (isAuthName(name)) auth.headers[name] = value
        }
    }
    fromHeaders(session.headers ?? {})
    if (session.credentials) {
        fromHeaders(session.credentials.headers)
        for (const [name, value] of Object.entries(session.credentials.cookies))
            if (isAuthName(name)) auth.cookies[name] = value
        for (const [name, value] of Object.entries(session.credentials.queryParams))
            if (isAuthName(name)) auth.queryParams[name] = value
    }
    return auth
}

/** Stable identity of a session's auth and scope; the same fingerprint is a duplicate session. */
export function sessionFingerprint(session: Session): string {
    const auth = sessionAuth(session)
    const sorted = (record: Record<string, string>) =>
        Object.entries(record).sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
    return JSON.stringify({
        patterns: [...(session.hostPatterns ?? [])].map((p) => p.toLowerCase()).sort(),
        headers: sorted(auth.headers),
        cookies: sorted(auth.cookies),
        query: sorted(auth.queryParams)
    })
}

/** Drop sessions whose id or auth fingerprint already appeared; first occurrence wins. */
export function dedupeSessions(sessions: readonly Session[]): Session[] {
    const ids = new Set<string>()
    const fingerprints = new Set<string>()
    const out: Session[] = []
    for (const session of sessions) {
        if (!session) continue
        const id = session.id?.trim()
        const fingerprint = sessionFingerprint(session)
        if ((id && ids.has(id)) || fingerprints.has(fingerprint)) continue
        if (id) ids.add(id)
        fingerprints.add(fingerprint)
        out.push(session)
    }
    return out
}

/** Enabled sessions applying to `host` (empty patterns match all), deduplicated. */
export function sessionsInScope(sessions: readonly Session[], host: string): Session[] {
    return dedupeSessions(
        sessions.filter(
            (s) => s.enabled && (!s.hostPatterns?.length || isHostIntercepted(s.hostPatterns, host))
        )
    )
}

/** Last two labels of a host, approximately its registrable domain; IPs and short hosts are their own. */
export function registrableDomain(host: string): string {
    const h = host.trim().toLowerCase().replace(/\.$/, '')
    const labels = h.split('.').filter(Boolean)
    if (labels.length <= 2 || /^\d+$/.test(labels[labels.length - 1] ?? '')) return h
    return labels.slice(-2).join('.')
}

/** Whether `a` (a session host or pattern) covers `b` (the captured request's host):
 *  equal, or `b` sits under `a` as a subdomain (e.g. `example.com` covers `api.example.com`). */
export function sameSubdomain(a: string, b: string): boolean {
    if (!a || !b) return false
    const x = a.trim().toLowerCase()
    const y = b.trim().toLowerCase()
    return x === y || y.endsWith('.' + x)
}

/**
 * Enabled, deduplicated sessions belonging to `host`'s subdomain: captured from a host
 * under it, scoped to it by pattern, or global (no host and no patterns).
 */
export function sessionsForAuthorizer(sessions: readonly Session[], host: string): Session[] {
    return dedupeSessions(
        sessions.filter((s) => {
            if (!s.enabled) return false
            if (s.host) return sameSubdomain(s.host, host)
            if (!s.hostPatterns?.length) return true
            return (
                isHostIntercepted(s.hostPatterns, host) ||
                s.hostPatterns.some(
                    (p) => !p.startsWith('!') && sameSubdomain(p.trim().replace(/^\*\./, ''), host)
                )
            )
        })
    )
}

/** The response facts an Authorizer verdict compares. */
export interface AuthorizerCellLike {
    status?: number
    bodySize?: number
    error?: string
}

/**
 * Whether a session's response looks like the anonymous one (same status and length:
 * the auth check may not be enforced) or like another session's (same data regardless
 * of identity). Errors never match.
 */
export function authorizerFlags(
    cell: AuthorizerCellLike | undefined,
    anonymous: AuthorizerCellLike | undefined,
    peers: readonly AuthorizerCellLike[]
): { matchesAnonymous: boolean; identicalToPeer: boolean } {
    const same = (a?: AuthorizerCellLike, b?: AuthorizerCellLike) =>
        !!a &&
        !!b &&
        !a.error &&
        !b.error &&
        a.status !== undefined &&
        a.status === b.status &&
        a.bodySize !== undefined &&
        a.bodySize === b.bodySize
    return {
        matchesAnonymous: same(cell, anonymous),
        identicalToPeer: peers.some((peer) => same(cell, peer))
    }
}

function cookieHeader(
    headers: Headers
): { key: string; cookies: Record<string, string> } | undefined {
    const key = Object.keys(headers).find((name) => name.toLowerCase() === 'cookie')
    return key ? { key, cookies: parseCookies(headers[key]) } : undefined
}

function setCookieHeader(headers: Headers, cookies: Record<string, string>): void {
    for (const name of Object.keys(headers))
        if (name.toLowerCase() === 'cookie') delete headers[name]
    const value = formatCookies(cookies)
    if (value) headers.Cookie = value
}

/**
 * Put a session's auth method on a request. With `replace` the request's own auth is
 * stripped first, so a matrix cell tests exactly one session (none = unauthenticated);
 * merging keeps the request's auth and only adds the session's.
 */
export function applySessionAuth(
    request: ComposeRequest,
    session: Session | undefined,
    replace = false
): ComposeRequest {
    const auth = session ? sessionAuth(session) : undefined
    if (!replace && !auth) return request
    const headers: Headers = { ...request.headers }
    let url = request.url
    if (replace) {
        for (const name of Object.keys(headers))
            if (name.toLowerCase() !== 'cookie' && isAuthName(name)) delete headers[name]
        const kept: Record<string, string> = {}
        for (const [name, value] of Object.entries(cookieHeader(headers)?.cookies ?? {}))
            if (!isAuthName(name)) kept[name] = value
        setCookieHeader(headers, kept)
        try {
            const parsed = new URL(url)
            for (const name of [...new Set([...parsed.searchParams.keys()])])
                if (isAuthName(name)) parsed.searchParams.delete(name)
            url = parsed.toString()
        } catch {
            // Keep the original URL; headers below still apply.
        }
    }
    if (!auth) return { ...request, headers, url }
    for (const [name, value] of Object.entries(auth.headers)) {
        if (replace) {
            for (const key of Object.keys(headers))
                if (key.toLowerCase() === name.toLowerCase()) delete headers[key]
        } else if (Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase())) {
            continue
        }
        headers[name] = value
    }
    if (Object.keys(auth.cookies).length)
        setCookieHeader(headers, { ...(cookieHeader(headers)?.cookies ?? {}), ...auth.cookies })
    if (Object.keys(auth.queryParams).length) {
        try {
            const parsed = new URL(url)
            for (const [name, value] of Object.entries(auth.queryParams))
                parsed.searchParams.set(name, value)
            url = parsed.toString()
        } catch {
            // Keep the original URL; headers above still apply.
        }
    }
    return { ...request, headers, url }
}

// ---- rules ---------------------------------------------------------------

export type RulePhase = 'request' | 'response'
export type RuleKind =
    'breakpoint' | 'rewrite' | 'mapLocal' | 'mapRemote' | 'block' | 'throttle' | 'fault'
export const ruleKinds: RuleKind[] = [
    'breakpoint',
    'rewrite',
    'mapLocal',
    'mapRemote',
    'block',
    'throttle',
    'fault'
]

/** Header, status, URL and body edits applied by a rewrite rule (or at a breakpoint). */
export interface Edit {
    method?: string
    /** Regular-expression replacement over the whole URL. */
    url?: { pattern: string; replacement: string }
    status?: number
    /** Header values to set; `null` removes the header. Names are case-insensitive. */
    headers?: Record<string, string | null>
    /** Replace the whole body (text). */
    body?: string
    /** Regular-expression replacement over a text body (`g` and `i` flags). */
    bodyReplace?: { pattern: string; replacement: string }
}

/**
 * Conditions on the request beyond its URL and method; every one given must hold. A value
 * is compared exactly, or as a case-insensitive wildcard when it contains `*`; an empty
 * value only asks for the header or parameter to be present.
 */
export interface RuleMatch {
    /** Request headers, by case-insensitive name. */
    headers?: Record<string, string>
    /** Query parameters; any occurrence of a repeated one may match. */
    query?: Record<string, string>
    /** Text the decoded request body contains. */
    body?: string
}

/** Scope an interceptor applies to; reuses the rules' URL/method/match syntax. Empty means global. */
export interface InterceptorScope {
    url?: string
    method?: string
    match?: RuleMatch
}

export interface SyntheticResponse {
    status: number
    statusMessage?: string
    headers?: Headers
    body?: string
}

/**
 * Serializable request interceptor registered over the agent wire or MCP. Functions
 * cannot cross processes, so this declares the edit to apply when the scope matches:
 * change method/url/headers/body, answer directly with `respond`, or fail with
 * `error` (502, or a dropped connection with `disconnect`). In-process callers may
 * instead register a callback with `Engine.addRequestInterceptor`.
 */
export interface RequestInterceptor {
    id: string
    name?: string
    enabled?: boolean
    scope?: InterceptorScope
    method?: string
    url?: string
    /** Header values to set; `null` removes the header. Names are case-insensitive. */
    headers?: Record<string, string | null>
    body?: string
    respond?: SyntheticResponse
    error?: string
    disconnect?: boolean
}

/** Serializable response interceptor; see {@link RequestInterceptor}. */
export interface ResponseInterceptor {
    id: string
    name?: string
    enabled?: boolean
    scope?: InterceptorScope
    status?: number
    statusMessage?: string
    headers?: Record<string, string | null>
    body?: string
    /** Replace the whole upstream response. Outer interceptors still see it. */
    response?: SyntheticResponse
    error?: string
    disconnect?: boolean
}

interface RuleBase {
    id: string
    enabled: boolean
    name?: string
    /** Wildcard URL pattern (`*` matches any run of characters); empty matches every URL. */
    url?: string
    /** Comma-separated methods, case-insensitive; empty matches every method. */
    method?: string
    match?: RuleMatch
}

export type Rule = RuleBase &
    (
        | { kind: 'breakpoint'; request?: boolean; response?: boolean }
        | { kind: 'rewrite'; request?: Edit; response?: Edit }
        | {
              kind: 'mapLocal'
              /** Absolute file path served as the response; `body` is used when empty. */
              file?: string
              body?: string
              status?: number
              contentType?: string
          }
        | {
              kind: 'mapRemote'
              /** Origin (scheme://host[:port]) the request is sent to instead; a path prefix is kept. */
              to: string
          }
        | { kind: 'block'; status?: number }
        | { kind: 'throttle'; latencyMs?: number; kbps?: number }
        | {
              kind: 'fault'
              /** `timeout` never answers; `close` drops the connection without an answer. */
              fault: 'timeout' | 'close'
          }
    )

/** Fields a user can change while a transaction is held at a breakpoint. */
export interface BreakpointEdit {
    method?: string
    url?: string
    status?: number
    headers?: Headers
    /**
     * Header values to set (`null` removes) on the message as it is on the wire, after
     * `headers`. Unlike a full `headers` set built from a transaction, this keeps repeated
     * headers such as `Set-Cookie` apart.
     */
    headerEdits?: Record<string, string | null>
    /** Text body; omitted keeps the original bytes (binary bodies cannot be edited). */
    body?: string
}

/** `*` matches any run of characters (including `/`); everything else is literal. */
export function matchWildcard(pattern: string, value: string): boolean {
    const p = pattern.trim()
    if (!p || p === '*') return true
    if (!p.includes('*')) return value === p || value.startsWith(p)
    return new RegExp('^' + p.split('*').map(escape).join('.*') + '$', 'i').test(value)
}

export function ruleMatches(rule: Pick<Rule, 'url' | 'method'>, method: string, url: string) {
    if (rule.method?.trim()) {
        const wanted = rule.method
            .split(',')
            .map((m) => m.trim().toUpperCase())
            .filter(Boolean)
        if (wanted.length && !wanted.includes(method.toUpperCase())) return false
    }
    return matchWildcard(rule.url ?? '', url)
}

const matchValue = (pattern: string, value: string) =>
    pattern === '' || (pattern.includes('*') ? matchWildcard(pattern, value) : value === pattern)

/**
 * The header and query conditions of a rule. The body condition is not checked here: it
 * needs the request body, which is only read when a rule that got this far asks for it.
 */
export function matchesRequest(
    match: RuleMatch | undefined,
    url: string,
    headers: Record<string, string | string[] | undefined>
): boolean {
    for (const [name, pattern] of Object.entries(match?.headers ?? {})) {
        const values = Object.entries(headers)
            .filter(
                ([key, value]) => key.toLowerCase() === name.toLowerCase() && value !== undefined
            )
            .flatMap(([, value]) => value as string | string[])
        if (!values.some((value) => matchValue(pattern, value))) return false
    }
    const conditions = Object.entries(match?.query ?? {})
    if (conditions.length) {
        if (!URL.canParse(url)) return false
        const query = new URL(url).searchParams
        for (const [name, pattern] of conditions)
            if (!query.getAll(name).some((value) => matchValue(pattern, value))) return false
    }
    return true
}

export const ruleLabel = (rule: Rule) => rule.name?.trim() || rule.kind

/**
 * A rule edit made outside the rules editor (the MCP tools). The agent applies it to the
 * live session and the window persists it, so both run the same idempotent step.
 */
export type RuleChange =
    /** Replace the rule with the same id in place, or append it. */
    | { action: 'put'; rule: Rule }
    | { action: 'enable'; ids: string[]; enabled: boolean }
    | { action: 'remove'; ids: string[] }

export function applyRuleChange(rules: Rule[], change: RuleChange): Rule[] {
    switch (change.action) {
        case 'put':
            return rules.some((r) => r.id === change.rule.id)
                ? rules.map((r) => (r.id === change.rule.id ? change.rule : r))
                : [...rules, change.rule]
        case 'enable':
            return rules.map((r) =>
                change.ids.includes(r.id) ? { ...r, enabled: change.enabled } : r
            )
        case 'remove':
            return rules.filter((r) => !change.ids.includes(r.id))
    }
}

export interface Settings {
    /** Proxy port; 0 asks the core for a free one. Defaults to 3606. */
    port: number
    sslHosts: string[]
    /** Host patterns excluded from HTTPS decryption (opaque tunnel). */
    sslNoHosts: string[]
    /**
     * Accept any upstream certificate on decrypted connections. Off by default: the
     * client only ever sees our own leaf, so a rejected upstream chain would otherwise
     * be invisible. Turn it on for self-signed or expired development backends.
     */
    insecureUpstream: boolean
    maxEntries: number
    maxBodyBytes: number
    /** Maximum decoded body bytes for compressed (gzip/deflate/br/zstd) responses. */
    maxDecodedBodyBytes: number
    /** Loopback port of the MCP endpoint; 0 disables it. */
    mcpPort: number
    /** Maximum requests returned by one MCP list_requests call for analysis. */
    mcpAnalysisRequestLimit: number
    /** Let MCP clients create, change and delete rules. Off unless the user allows it. */
    mcpRuleChanges: boolean
    /** Absolute paths of .proto files used to decode gRPC messages. */
    protoFiles: string[]
    /** Interception rules, applied in order. */
    rules: Rule[]
    /** Rate-limiting and safety controls for automated (fuzzer/scanner) requests only. */
    securityTests: SecurityTests
}

export interface SecurityTests {
    /** Delay between automatically generated requests, in ms. */
    delayMs: number
    /** Extra random delay added to each request, in ms; actual = delay + random(0, jitter). */
    jitterMs: number
    /** Maximum automated requests in flight at once. */
    maxConcurrent: number
    /** Maximum automated requests per second; null disables it. */
    rps: number | null
    /** Stop after N consecutive failures; null disables it. */
    stopOnFailures: number | null
    /** Default timeout per automated request, in ms. */
    timeoutMs: number
}

export const defaultSettings: Settings = {
    port: 3606,
    sslHosts: ['*'],
    sslNoHosts: [],
    insecureUpstream: false,
    maxEntries: 2000,
    maxBodyBytes: 512 * 1024,
    maxDecodedBodyBytes: 64 * 1024 * 1024,
    mcpPort: 3607,
    mcpAnalysisRequestLimit: 15,
    mcpRuleChanges: false,
    protoFiles: [],
    rules: [],
    securityTests: {
        delayMs: 0,
        jitterMs: 0,
        maxConcurrent: 1,
        rps: 10,
        stopOnFailures: 10,
        timeoutMs: 30000
    }
}

export interface LogEntry {
    time: number
    level: 'info' | 'warn' | 'error'
    message: string
}

export interface ComposeRequest {
    url: string
    method: string
    headers: Headers
    body: string
    /** Binary payloads are transported losslessly through the webview as base64. */
    bodyEncoding?: 'base64'
    replayOf?: string
    /**
     * Return the transaction as soon as a breakpoint holds it instead of waiting for it to
     * finish; the connection stays open so it can still be resumed.
     */
    returnPaused?: boolean
}

// ---- fuzzing -------------------------------------------------------------

/** Text selected with "Set Fuzz" is replaced by this token and filled verbatim. */
export const FUZZ_MARKER = '$FUZZ$'
/** The same token after URLSearchParams / percent-encoding (`$` becomes `%24`). */
const ENCODED_FUZZ_MARKER = encodeURIComponent(FUZZ_MARKER)

/** Marker check for one value; accepts the percent-encoded form used in URLs/forms. */
export const hasFuzzMarkerText = (value: string) =>
    value.includes(FUZZ_MARKER) || value.toLowerCase().includes(ENCODED_FUZZ_MARKER.toLowerCase())

/** A value in the base request that each wordlist entry can replace. */
export type FuzzTarget =
    | { kind: 'query'; name: string }
    | { kind: 'header'; name: string }
    | { kind: 'form'; name: string }
    | { kind: 'json'; name: string }
    | { kind: 'marker'; index: number }
    | { kind: 'body' }

export const fuzzTargetKey = (target: FuzzTarget) =>
    target.kind === 'body'
        ? target.kind
        : target.kind === 'marker'
          ? `${target.kind}:${target.index}`
          : `${target.kind}:${target.name}`

export const fuzzTargetLabel = (target: FuzzTarget) => {
    if (target.kind === 'body') return 'Body'
    if (target.kind === 'marker') return `Marker ${target.index + 1}`
    const prefix = { query: 'Query', header: 'Header', form: 'Form', json: 'Body JSON' }[
        target.kind
    ]
    return `${prefix}: ${target.name}`
}

/** Is the marker present anywhere in the request that is sent? */
export const hasFuzzMarker = (request: Pick<ComposeRequest, 'url' | 'headers' | 'body'>) =>
    [request.url, ...Object.entries(request.headers).flat(), request.body].some(hasFuzzMarkerText)

/** Fuzzable values of a request, in the order they appear. */
export function fuzzTargets(
    request: Pick<ComposeRequest, 'url' | 'headers' | 'body' | 'bodyEncoding'>
): FuzzTarget[] {
    const targets: FuzzTarget[] = []
    let markerIndex = 0
    const addMarkers = (value: string) => {
        const matches = value.match(/\$FUZZ\$|%24FUZZ%24/gi) ?? []
        for (const _match of matches) targets.push({ kind: 'marker', index: markerIndex++ })
    }
    addMarkers(request.url)
    for (const [name, value] of Object.entries(request.headers)) {
        addMarkers(name)
        addMarkers(value)
    }
    addMarkers(request.body)
    try {
        const params = new Set([...new URL(request.url).searchParams.keys()])
        for (const name of params) targets.push({ kind: 'query', name })
    } catch {
        // An incomplete URL still offers headers and the body.
    }
    const skip = new Set(['host', 'content-length', 'connection', 'transfer-encoding'])
    const seen = new Set<string>()
    for (const name of Object.keys(request.headers)) {
        const key = name.toLowerCase()
        if (skip.has(key) || seen.has(key)) continue
        seen.add(key)
        targets.push({ kind: 'header', name })
    }
    if (!request.bodyEncoding && request.body.trim()) {
        const type = Object.entries(request.headers)
            .find(([name]) => name.toLowerCase() === 'content-type')?.[1]
            ?.split(';')[0]
            .trim()
            .toLowerCase()
        // Only top-level fields of text bodies are offered; multipart and binary are
        // left to the whole-body target, which forwards their bytes unchanged.
        if (type === 'application/x-www-form-urlencoded') {
            const fields = new Set([...new URLSearchParams(request.body).keys()])
            for (const name of fields) targets.push({ kind: 'form', name })
        } else if (type?.endsWith('json')) {
            try {
                const data: unknown = JSON.parse(request.body)
                if (data && typeof data === 'object' && !Array.isArray(data))
                    for (const name of Object.keys(data)) targets.push({ kind: 'json', name })
            } catch {
                // An invalid body still offers the whole-body target below.
            }
        }
    }
    if (!request.bodyEncoding) targets.push({ kind: 'body' })
    return targets
}

/** Replace one target with a payload, keeping the rest of the request unchanged. */
export function applyFuzz(
    request: ComposeRequest,
    target: FuzzTarget,
    payload: string
): ComposeRequest {
    if (target.kind === 'body') return { ...request, body: payload, bodyEncoding: undefined }
    if (target.kind === 'marker') {
        let remaining = target.index
        const replace = (value: string) => {
            let replaced = false
            const result = value.replace(/\$FUZZ\$|%24FUZZ%24/gi, (marker) => {
                if (remaining > 0) {
                    remaining--
                    return marker
                }
                if (remaining < 0) return marker
                remaining = -1
                replaced = true
                return marker.startsWith('%') ? encodeURIComponent(payload) : payload
            })
            return { value: result, replaced }
        }
        const encodeBasic = (credentials: string) =>
            'Basic ' +
            btoa(
                Array.from(new TextEncoder().encode(credentials), (b) =>
                    String.fromCharCode(b)
                ).join('')
            )
        const url = replace(request.url).value
        const headers = Object.fromEntries(
            Object.entries(request.headers).map(([name, value]) => {
                const replacedName = replace(name)
                const replacedValue = replace(value)
                const filled =
                    replacedValue.replaced && /^Basic\s/i.test(value)
                        ? encodeBasic(replacedValue.value.replace(/^Basic\s+/i, ''))
                        : replacedValue.value
                return [replacedName.value, filled]
            })
        )
        const body = replace(request.body).value
        return {
            ...request,
            url,
            headers,
            body
        }
    }
    if (target.kind === 'form') {
        const params = new URLSearchParams(request.body)
        params.set(target.name, payload)
        return { ...request, body: params.toString() }
    }
    if (target.kind === 'json') {
        const data: unknown = JSON.parse(request.body)
        if (!data || typeof data !== 'object' || Array.isArray(data))
            throw new Error('Fuzz target is not a JSON object')
        return {
            ...request,
            body: JSON.stringify({ ...(data as Record<string, unknown>), [target.name]: payload })
        }
    }
    if (target.kind === 'header') {
        const headers: Headers = {}
        let found = false
        for (const [name, value] of Object.entries(request.headers)) {
            if (name.toLowerCase() === target.name.toLowerCase()) {
                headers[name] = payload
                found = true
            } else headers[name] = value
        }
        if (!found) headers[target.name] = payload
        return { ...request, headers }
    }
    const url = new URL(request.url)
    url.searchParams.set(target.name, payload)
    return { ...request, url: url.toString() }
}

export interface AgentState {
    running: boolean
    recording: boolean
    port: number
    certificatePath: string
    caBundlePath?: string
    /** PKCS#12 trust store (public roots + Tapline CA) for JVM clients. */
    truststorePath: string
    clients: number
    pid: number
    corePid?: number
    coreVersion?: string
    /** Extension release running the shared agent; used for upgrade handover. */
    agentVersion?: string
    /** Port the MCP endpoint is listening on, 0 when disabled or failed. */
    mcpPort?: number
    /** Modification time of the agent script, so clients notice a stale agent. */
    build?: number
    /** Whether the interceptor chain is active; absent on a stale agent. */
    interceptorsActive?: boolean
    /** Whether every request and response is held at a breakpoint. */
    intercepting?: boolean
    /** Registered request interceptors. */
    requestInterceptors?: (RequestInterceptor & { enabled: boolean })[]
    /** Registered response interceptors. */
    responseInterceptors?: (ResponseInterceptor & { enabled: boolean })[]
}

export type Event =
    | { type: 'transaction'; transaction: Transaction }
    | { type: 'removed'; ids: string[] }
    | { type: 'reset' }
    /**
     * The transaction set changed outside the normal agent stream (e.g. a project was
     * loaded). Windows refresh the traffic tree and stats view.
     */
    | { type: 'projectLoaded' }
    | { type: 'log'; log: LogEntry }
    | { type: 'state'; state: AgentState }
    /**
     * Interceptors were changed through the agent. Windows receive the new list.
     */
    | {
          type: 'interceptors'
          requestInterceptors: (RequestInterceptor & { enabled: boolean })[]
          responseInterceptors: (ResponseInterceptor & { enabled: boolean })[]
          active: boolean
          intercepting: boolean
      }
    /**
     * Rules were changed through the agent. A window stores the change in its settings and
     * answers with `rulesSaved` and the same `ack`. After `deadline` (epoch ms) the agent
     * has given up and undone the change, so the window must not store it any more.
     */
    | { type: 'rules'; change: RuleChange; ack: string; deadline: number }

/** Wildcard host match: `*` any, `*.example.com` subdomains, exact otherwise. */
export function matchHost(pattern: string, host: string): boolean {
    const p = pattern.trim().toLowerCase()
    const h = host.toLowerCase()
    if (!p) return false
    if (p === '*') return true
    if (p.startsWith('*.')) return h === p.slice(2) || h.endsWith(p.slice(1))
    if (p.includes('*')) return new RegExp('^' + p.split('*').map(escape).join('.*') + '$').test(h)
    return h === p
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Checks if a host should be intercepted according to patterns.
 * Patterns starting with `!` are exclusion rules (e.g. `!*.alayanew.com` or `!vcluster.*`).
 * A host is intercepted if it matches at least one positive pattern and does not match any negative pattern.
 */
export function isHostIntercepted(patterns: readonly string[], host: string): boolean {
    const positive: string[] = []
    const negative: string[] = []
    for (const p of patterns) {
        const trimmed = p.trim()
        if (trimmed.startsWith('!')) {
            if (trimmed.length > 1) negative.push(trimmed.slice(1))
        } else if (trimmed) {
            positive.push(trimmed)
        }
    }
    if (negative.some((p) => matchHost(p, host))) return false
    return positive.some((p) => matchHost(p, host))
}

/** The enabled session whose host patterns match `host`, or undefined. First match wins. */
export function sessionForHost(sessions: readonly Session[], host: string): Session | undefined {
    for (const session of sessions) {
        if (!session.enabled) continue
        if (!session.hostPatterns.length) return session
        if (isHostIntercepted(session.hostPatterns, host)) return session
    }
    return undefined
}

/** A session "belongs" to `host` when its own host matches or its patterns intercept it. */
const sessionMatchesHost = (s: Session, host: string) =>
    s.host === host || isHostIntercepted(s.hostPatterns, host)

/** Every session, emptied: only session data is dropped, never requests. */
export function clearAllSessions(): Session[] {
    return []
}

/** Sessions left after removing every session that belongs to `host`. */
export function clearHostSessions(sessions: readonly Session[], host: string): Session[] {
    return sessions.filter((s) => !sessionMatchesHost(s, host))
}

/** Sessions left after removing only the one with the given id. */
export function clearSession(sessions: readonly Session[], id: string): Session[] {
    return sessions.filter((s) => s.id !== id)
}

export function toCurl(
    t: Pick<Transaction, 'method' | 'url' | 'requestHeaders' | 'requestBody' | 'requestBinary'>
) {
    const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"
    const parts = ['curl', '-X', t.method, quote(t.url)]
    for (const [name, value] of Object.entries(t.requestHeaders))
        if (
            !['host', 'content-length', 'connection', 'transfer-encoding'].includes(
                name.toLowerCase()
            )
        )
            parts.push('-H', quote(`${name}: ${value}`))
    if (t.requestBody && !t.requestBinary) parts.push('--data-raw', quote(t.requestBody))
    return parts.join(' ')
}

export function pretty(text: string): string {
    try {
        return JSON.stringify(JSON.parse(text), null, 2)
    } catch {
        return text
    }
}

export function bytes(n: number): string {
    return n < 1024
        ? `${n}B`
        : n < 1048576
          ? `${(n / 1024).toFixed(1)}K`
          : `${(n / 1048576).toFixed(1)}M`
}

export function duration(ms: number): string {
    return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`
}

export function formatHttpVersion(v?: string): string {
    if (!v) return ''
    return v.startsWith('HTTP/') ? v : `HTTP/${v}`
}

/** Consistent local time with date across the webview; avoids mixed date formats. */
export function formatTime(ts: number): string {
    return new Date(ts).toLocaleString(undefined, { hour12: false })
}

/** HAR 1.2 export of completed HTTP transactions. */
export function toHAR(items: Transaction[], creator = { name: 'Tapline', version: '0.1.0' }) {
    const headers = (h: Headers) => Object.entries(h).map(([name, value]) => ({ name, value }))
    const mime = (h: Headers) =>
        Object.entries(h).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''
    return {
        log: {
            version: '1.2',
            creator,
            entries: items.map((t) => {
                const url = new URL(t.url)
                return {
                    startedDateTime: new Date(t.timestamp).toISOString(),
                    time: t.duration,
                    request: {
                        method: t.method,
                        url: t.url,
                        httpVersion: `HTTP/${t.httpVersion ?? '1.1'}`,
                        cookies: [],
                        headers: headers(t.requestHeaders),
                        queryString: [...url.searchParams].map(([name, value]) => ({
                            name,
                            value
                        })),
                        headersSize: -1,
                        bodySize: t.requestBytes,
                        ...(t.requestBody
                            ? {
                                  postData: {
                                      mimeType: mime(t.requestHeaders),
                                      text: t.requestBody,
                                      ...(t.requestBinary ? { encoding: 'base64' } : {})
                                  }
                              }
                            : {})
                    },
                    response: {
                        status: t.status ?? 0,
                        statusText: t.statusMessage ?? '',
                        httpVersion: `HTTP/${t.httpVersion ?? '1.1'}`,
                        cookies: [],
                        headers: headers(t.responseHeaders),
                        content: {
                            size: t.responseBytes,
                            mimeType: mime(t.responseHeaders),
                            text: t.responseBody,
                            ...(t.responseBinary ? { encoding: 'base64' } : {})
                        },
                        redirectURL: t.responseHeaders.location ?? '',
                        headersSize: -1,
                        bodySize: t.responseBytes
                    },
                    cache: {},
                    timings: {
                        blocked: -1,
                        dns: t.timings?.dns ?? -1,
                        connect: t.timings?.connect ?? -1,
                        ssl: t.timings?.tls ?? -1,
                        send: t.timings?.send ?? 0,
                        wait: t.timings?.wait ?? 0,
                        receive: t.timings?.receive ?? 0
                    },
                    serverIPAddress:
                        t.serverAddress?.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') ?? '',
                    _client: t.client
                }
            })
        }
    }
}
