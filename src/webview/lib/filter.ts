// Pure filtering and sorting for the sequence table; covered by src/test/webview/webview.test.ts.
import { matchWildcard, type FindingSeverity, type HighlightColor } from '../../shared/model'
import { isTargetRequest } from '../../shared/targets'
import type { Row } from '../types/messages'

export type Quick =
    | '2xx'
    | '3xx'
    | '4xx'
    | '5xx'
    | 'pending'
    | 'error'
    | 'success'
    | 'json'
    | 'js'
    | 'html'
    | 'ws'
    | 'params'
    | 'noparams'
    | `interesting:${string}`
    | `vuln:${FindingSeverity}`
    | `color:${HighlightColor}`
export const quickFilters: (Quick | 'all')[] = [
    'all',
    '2xx',
    '3xx',
    '4xx',
    '5xx',
    'pending',
    'error',
    'success',
    'json',
    'js',
    'html',
    'ws',
    'params',
    'noparams',
    'interesting:sqli',
    'interesting:ssrf',
    'interesting:xss',
    'interesting:lfi',
    'interesting:rce',
    'interesting:xxe',
    'interesting:ssti',
    'interesting:fileupload',
    'interesting:jwt',
    'interesting:graphql',
    'interesting:accesscontrol',
    'interesting:prototypepollution',
    'interesting:openredirect',
    'interesting:idor',
    'vuln:critical',
    'vuln:high',
    'vuln:medium',
    'vuln:low',
    'vuln:info',
    'color:red',
    'color:orange',
    'color:yellow',
    'color:green',
    'color:blue',
    'color:purple'
]

/** Vulnerability category aliases, shared by the `interesting:` text search and the quick filter. */
const INTERESTING_ALIASES: Record<string, string> = {
    sql: 'sqli',
    sqli: 'sqli',
    nosql: 'nosqli',
    mongo: 'nosqli',
    ssrf: 'ssrf',
    xss: 'xss',
    lfi: 'lfi',
    path: 'lfi',
    traversal: 'lfi',
    or: 'openredirect',
    redirect: 'openredirect',
    openredirect: 'openredirect',
    rce: 'rce',
    cmd: 'rce',
    cmdi: 'rce',
    xxe: 'xxe',
    ssti: 'ssti',
    template: 'ssti',
    tpl: 'ssti',
    upload: 'fileupload',
    fileupload: 'fileupload',
    auth: 'auth',
    token: 'auth',
    gql: 'graphql',
    graphql: 'graphql',
    jwt: 'jwt',
    idor: 'accesscontrol',
    authz: 'accesscontrol',
    access: 'accesscontrol',
    prototype: 'prototypepollution',
    pp: 'prototypepollution'
}

/** Scope filter: which traffic to show. Multiselect, combined with OR. */
export type Scope = 'targets' | 'oob'

export interface Filters {
    text: string
    quick: Quick[]
    host?: string
    hostTarget?: boolean
    targets?: string[]
    /** Active scope; empty means All. Multiselect, combined with OR. */
    scope: Scope[]
    hideTunnels: boolean
}

export const defaultFilters: Filters = {
    text: '',
    quick: [],
    scope: [],
    hideTunnels: false
}

/** Reset transient filters. */
export function resetFilters(current: Filters, overrides: Partial<Filters> = {}): Filters {
    return { ...defaultFilters, ...overrides }
}

export type Column =
    | 'sequence'
    | 'status'
    | 'method'
    | 'httpVersion'
    | 'url'
    | 'serverAddress'
    | 'timestamp'
    | 'duration'
    | 'responseBytes'
export const columns: Column[] = [
    'sequence',
    'status',
    'method',
    'httpVersion',
    'url',
    'serverAddress',
    'timestamp',
    'duration',
    'responseBytes'
]

export interface Sort {
    column: Column
    ascending: boolean
}

export const defaultSort: Sort = { column: 'timestamp', ascending: true }

// ---- query language --------------------------------------------------------
//
//   status:5xx method:post host:*.example.com path:/v1 type:json proto:grpc
//   size>10k dur>500 param:ssrf body:"not found" header:authorization header:x-id=42 -status:2xx
//
// Words without a key match the URL, method, status or error text. `body`, `header`,
// `req` and `res` need headers and bodies, which rows do not carry: those terms are
// evaluated by the extension host (`remote`) and joined by transaction id.

export type Key =
    | 'status'
    | 'method'
    | 'host'
    | 'server'
    | 'path'
    | 'url'
    | 'type'
    | 'proto'
    | 'size'
    | 'dur'
    | 'rule'
    | 'param'
    | 'color'
    | 'body'
    | 'header'
    | 'req'
    | 'res'
    | 'text'

export interface Term {
    key: Key
    /** `=`, `>` or `<`; only `>`/`<` are meaningful for numeric keys. */
    op: '=' | '>' | '<'
    value: string
    negate: boolean
}

export const remoteKeys: Key[] = ['body', 'header', 'req', 'res']

const aliases: Record<string, Key> = {
    status: 'status',
    code: 'status',
    method: 'method',
    host: 'host',
    domain: 'host',
    server: 'server',
    ip: 'server',
    path: 'path',
    url: 'url',
    type: 'type',
    mime: 'type',
    proto: 'proto',
    protocol: 'proto',
    version: 'proto',
    size: 'size',
    bytes: 'size',
    dur: 'dur',
    duration: 'dur',
    time: 'dur',
    rule: 'rule',
    param: 'param',
    params: 'param',
    color: 'color',
    highlight: 'color',
    hl: 'color',
    body: 'body',
    header: 'header',
    req: 'req',
    request: 'req',
    res: 'res',
    response: 'res'
}

/** One token per match: an optional `-key:` prefix, then a quoted or bare value. */
const token = /(?:(-?)([a-z]+)([:=><]))?(?:"([^"]*)"|(\S+))/gi

export function parseQuery(text: string): Term[] {
    const terms: Term[] = []
    for (const m of text.matchAll(token)) {
        const [, minus, name, op, quoted, bare] = m
        const rawValue = quoted ?? bare ?? ''
        const isUrlScheme = op === ':' && rawValue.startsWith('//')
        const key = name && !isUrlScheme ? aliases[name.toLowerCase()] : undefined
        let value = rawValue
        let negate = minus === '-'
        if (!key) {
            // Not a known key or a full URL with scheme (e.g. `http://...`):
            // the whole token is free text (keeps `foo:bar` and URLs searchable).
            value = (name ? `${name}${op}` : '') + value
            if (!name && value.startsWith('-') && value.length > 1) {
                negate = true
                value = value.slice(1)
            }
            if (value) terms.push({ key: 'text', op: '=', value: value.toLowerCase(), negate })
            continue
        }
        if (value === '') continue
        terms.push({ key, op: op === '>' || op === '<' ? op : '=', value, negate })
    }
    return terms
}

/** `10k`, `2m`, `500` → bytes/ms. */
export function number(value: string): number {
    const m = /^([\d.]+)\s*([kmg]?)b?$/i.exec(value.trim())
    if (!m) return NaN
    const scale = { '': 1, k: 1024, m: 1048576, g: 1073741824 }[m[2].toLowerCase()] ?? 1
    return parseFloat(m[1]) * scale
}

function compare(actual: number, op: Term['op'], value: string) {
    const wanted = op === '=' ? parseFloat(value) : number(value)
    if (Number.isNaN(wanted)) return true
    return op === '>' ? actual > wanted : op === '<' ? actual < wanted : actual === wanted
}

function statusMatches(row: Row, value: string) {
    const v = value.toLowerCase()
    if (v === 'pending') return row.state === 'pending'
    if (v === 'error' || v === 'err') return row.state === 'error' || (row.status ?? 0) >= 400
    if (v === 'paused') return !!row.paused
    if (/^\dxx$/.test(v)) return Math.floor((row.status ?? 0) / 100) === Number(v[0])
    return String(row.status ?? '').startsWith(v)
}

function protoMatches(row: Row, value: string) {
    const v = value.toLowerCase()
    if (v === 'ws' || v === 'websocket') return row.websocket
    if (v === 'sse') return row.events !== undefined
    if (v === 'grpc') return row.grpc
    if (v === 'h1' || v === 'http1' || v === 'http/1.1' || v === '1.1')
        return row.httpVersion === '1.1' || row.httpVersion === '1.0'
    if (
        v === 'h2' ||
        v === 'http2' ||
        v === 'http/2' ||
        v === 'http/2.0' ||
        v === '2.0' ||
        v === '2'
    )
        return row.httpVersion === '2.0' || row.httpVersion === '2'
    if (
        v === 'h3' ||
        v === 'http3' ||
        v === 'http/3' ||
        v === 'http/3.0' ||
        v === '3.0' ||
        v === '3'
    )
        return row.httpVersion === '3.0' || row.httpVersion === '3'
    if (v === 'tls' || v === 'https') return row.tls
    if (v === 'connect' || v === 'tunnel') return row.scheme === 'connect'
    return row.scheme === v || `${row.scheme} http/${row.httpVersion ?? ''}`.includes(v)
}

export function isJsRow(row: Row): boolean {
    const ct = row.contentType ?? ''
    const isJsType =
        ct.includes('javascript') ||
        ct.includes('ecmascript') ||
        ct === 'text/js' ||
        ct === 'application/js' ||
        ct.includes('typescript')
    const isJsUrl =
        /\.(?:[mc]?js|ts|jsx|tsx)($|\?)/i.test(row.path ?? '') ||
        /\.(?:[mc]?js|ts|jsx|tsx)($|\?)/i.test(row.url ?? '')
    return isJsType || isJsUrl
}

export function isHtmlRow(row: Row): boolean {
    if (row.scheme === 'connect' || row.method === 'OPTIONS') return false
    const isHtmlUrl =
        /\.(?:html?|xhtml)($|\?)/i.test(row.path ?? '') ||
        /\.(?:html?|xhtml)($|\?)/i.test(row.url ?? '') ||
        /\/html($|\?)/i.test(row.path ?? '') ||
        /\/html($|\?)/i.test(row.url ?? '')
    const isHtmlType = (row.contentType ?? '').includes('html')
    if (!isHtmlType && !isHtmlUrl) return false
    // If the URL explicitly targets .html / .htm / /html, keep it even on error.
    if (isHtmlUrl) return true
    // Otherwise, exclude 4xx/5xx errors and redirects that merely happen to return default HTML error pages
    if ((row.status ?? 0) >= 400 || row.state === 'error') return false
    if (row.status === 301 || row.status === 302 || row.status === 307 || row.status === 308)
        return false
    return true
}

export function isJsonRow(row: Row): boolean {
    return (
        (row.contentType ?? '').includes('json') ||
        /\.json($|\?)/i.test(row.path ?? '') ||
        /\.json($|\?)/i.test(row.url ?? '')
    )
}

/** Whether one local term holds for a row. */
export function termMatches(row: Row, term: Term): boolean {
    const v = term.value
    const lower = v.toLowerCase()
    let hit: boolean
    switch (term.key) {
        case 'text': {
            const ctMatch =
                lower === 'js'
                    ? isJsRow(row)
                    : (row.contentType ?? '').toLowerCase().includes(lower)
            hit =
                row.url.toLowerCase().includes(lower) ||
                row.method.toLowerCase().includes(lower) ||
                String(row.status ?? '').startsWith(lower) ||
                ctMatch ||
                (lower === 'html' && isHtmlRow(row)) ||
                (lower === 'json' && isJsonRow(row)) ||
                (lower === 'ws' &&
                    Boolean(
                        row.websocket ||
                        row.scheme === 'ws' ||
                        row.scheme === 'wss' ||
                        row.status === 101
                    )) ||
                (row.error ?? '').toLowerCase().includes(lower)
            break
        }
        case 'status':
            hit = statusMatches(row, v)
            break
        case 'method':
            hit = v
                .split(',')
                .map((m) => m.trim().toLowerCase())
                .includes(row.method.toLowerCase())
            break
        case 'host':
            hit = v.includes('*')
                ? matchWildcard(v, row.host)
                : row.host.toLowerCase().includes(lower)
            break
        case 'server':
            hit = (row.serverAddress ?? '').toLowerCase().includes(lower)
            break
        case 'path':
            hit = v.includes('*')
                ? matchWildcard(v, row.path)
                : row.path.toLowerCase().includes(lower)
            break
        case 'url':
            hit = v.includes('*')
                ? matchWildcard(v, row.url)
                : row.url.toLowerCase().includes(lower)
            break
        case 'type':
            hit =
                lower === 'js'
                    ? isJsRow(row)
                    : lower === 'html'
                      ? isHtmlRow(row)
                      : lower === 'json'
                        ? isJsonRow(row)
                        : lower === 'ws'
                          ? Boolean(
                                row.websocket ||
                                row.scheme === 'ws' ||
                                row.scheme === 'wss' ||
                                row.status === 101
                            )
                          : (row.contentType ?? '').includes(lower)
            break
        case 'proto':
            hit = protoMatches(row, v)
            break
        case 'size':
            hit = compare(row.responseBytes, term.op, v)
            break
        case 'dur':
            hit = row.state !== 'pending' && compare(row.duration, term.op, v)
            break
        case 'rule':
            hit =
                lower === 'none' || lower === 'false' || lower === '0' ? !row.rules : row.rules > 0
            break
        case 'color':
            hit = lower === 'none' || lower === 'unhighlighted' ? !row.color : row.color === lower
            break
        case 'param': {
            const aliases = INTERESTING_ALIASES
            const wanted = aliases[lower] ?? lower
            hit =
                lower === 'any' || lower === 'all'
                    ? !!row.paramHits?.length
                    : !!row.paramHits?.some(
                          (category) => category.toLowerCase().replace(/\s+/g, '') === wanted
                      )
            break
        }
        default:
            // Remote terms are evaluated together by the host; see `matches`.
            return true
    }
    return term.negate ? !hit : hit
}

function quickStatusMatches(row: Row, quick: Quick): boolean {
    if (quick === 'pending') return row.state === 'pending'
    if (quick === 'error') return row.state === 'error' || (row.status ?? 0) >= 400
    if (quick === 'success')
        return (
            row.state !== 'pending' &&
            row.state !== 'error' &&
            (row.status ?? 0) >= 200 &&
            (row.status ?? 0) < 400
        )
    return Math.floor((row.status ?? 0) / 100) === Number(quick[0])
}

/** Normalize a param-hit category the same way quick filter values are stored. */
function normalizeInteresting(category: string): string {
    const normalized = category.toLowerCase().replace(/\s+/g, '')
    return INTERESTING_ALIASES[normalized] ?? normalized
}

function typeMatches(row: Row, quick: Quick): boolean {
    switch (quick) {
        case 'json':
            return isJsonRow(row)
        case 'js':
            return isJsRow(row)
        case 'html':
            return isHtmlRow(row)
        case 'ws':
            return Boolean(
                row.websocket || row.scheme === 'ws' || row.scheme === 'wss' || row.status === 101
            )
        default:
            return false
    }
}

function quickMatches(row: Row, selected: Quick[]): boolean {
    const statuses = selected.filter((quick) =>
        ['1xx', '2xx', '3xx', '4xx', '5xx', 'pending', 'error', 'success'].includes(quick)
    )
    const types = selected.filter((quick) => ['json', 'js', 'html', 'ws'].includes(quick))
    const colors = selected.filter((quick) => quick.startsWith('color:'))
    const interesting = selected.filter((quick) => quick.startsWith('interesting:'))
    const vulns = selected.filter((quick) => quick.startsWith('vuln:'))
    return (
        (!statuses.length || statuses.some((quick) => quickStatusMatches(row, quick))) &&
        (!types.length || types.some((quick) => typeMatches(row, quick))) &&
        (!colors.length || colors.some((quick) => row.color === quick.slice('color:'.length))) &&
        (!interesting.length ||
            !!row.paramHits?.some((hit) =>
                interesting.some(
                    (quick) =>
                        normalizeInteresting(hit) ===
                        normalizeInteresting(quick.slice('interesting:'.length))
                )
            )) &&
        (!vulns.length ||
            !!(row.securityFindings ?? row.aiFindings)?.some((finding) =>
                vulns.some((quick) => finding.severity === quick.slice('vuln:'.length))
            )) &&
        (!selected.includes('params') || row.hasParams) &&
        (!selected.includes('noparams') || !row.hasParams)
    )
}

/** Out-of-band scope: rows talking to the OOB endpoint host (or naming it in the URL). */
function oobHostMatches(row: Row, host: string): boolean {
    const h = host.toLowerCase()
    const target = row.host.toLowerCase()
    return target === h || target.endsWith(`.${h}`) || row.url.toLowerCase().includes(h)
}

function scopeMatches(row: Row, filters: Filters, oobHosts?: string[]): boolean {
    if (!filters.scope?.length) return true
    return filters.scope.some((scope) =>
        scope === 'targets'
            ? isTargetRequest(row.host, row.path, filters.targets ?? [])
            : (oobHosts?.some((host) => oobHostMatches(row, host)) ?? false)
    )
}

/**
 * Whether a row passes the filters. `remote` holds the ids the host found for the
 * query's body/header terms; while it is undefined those terms are treated as true.
 */
export function matches(
    row: Row,
    filters: Filters,
    terms: Term[] = parseQuery(filters.text),
    remote?: Set<string>,
    oobHosts?: string[]
): boolean {
    if (filters.hideTunnels && row.scheme === 'connect') return false
    if (
        filters.host &&
        (filters.hostTarget
            ? !isTargetRequest(row.host, row.path, [filters.host])
            : row.host !== filters.host)
    )
        return false
    if (!quickMatches(row, filters.quick)) return false
    if (!scopeMatches(row, filters, oobHosts)) return false
    if (!terms.every((term) => termMatches(row, term))) return false
    // The host answers the body/header terms as one id set (all of them together).
    return !remote || !terms.some((t) => remoteKeys.includes(t.key)) || remote.has(row.id)
}

/** The part of a query the host must evaluate, as text, or '' when there is none. */
export function remoteQuery(terms: Term[]): string {
    return terms
        .filter((t) => remoteKeys.includes(t.key))
        .map((t) => `${t.negate ? '-' : ''}${t.key}${t.op}${JSON.stringify(t.value)}`)
        .join(' ')
}

const key = (row: Row, column: Column): string | number =>
    column === 'timestamp' ? row.sequence : (row[column] ?? '')

/** Stable sort; ties fall back to capture order so live updates never shuffle rows. */
export function sortRows(rows: Row[], sort: Sort): Row[] {
    return [...rows].sort((a, b) => {
        const x = key(a, sort.column)
        const y = key(b, sort.column)
        const order =
            typeof x === 'number' && typeof y === 'number'
                ? x - y
                : String(x).localeCompare(String(y))
        return (sort.ascending ? order : -order) || a.sequence - b.sequence
    })
}

export function toggleSort(sort: Sort, column: Column): Sort {
    return {
        column,
        ascending: sort.column === column ? !sort.ascending : column !== 'responseBytes'
    }
}

export function isFiltered(filters: Filters): boolean {
    return (
        !!filters.text.trim() ||
        filters.quick.length > 0 ||
        !!filters.host ||
        (filters.scope?.length ?? 0) > 0 ||
        filters.hideTunnels
    )
}
