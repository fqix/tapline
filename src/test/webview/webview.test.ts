import { describe, expect, it } from 'vitest'
import { formatHttpVersion, formatTime, type Transaction } from '../../shared/model'
import { searchTransactions } from '../../utils/search'
import {
    defaultFilters,
    defaultSort,
    isFiltered,
    isHtmlRow,
    isJsRow,
    isJsonRow,
    matches,
    parseQuery,
    quickFilters,
    remoteQuery,
    resetFilters,
    sortRows,
    toggleSort,
    type Filters
} from '../../webview/lib/filter'
import {
    findJwts,
    formFields,
    imageType,
    isMarkup,
    jwtClaims,
    prettyMarkup,
    relativeTime
} from '../../webview/lib/http'
import { tokenize } from '../../webview/lib/jsonHighlight'
import { base64urlEncode } from '../../shared/security/auth/tokens'
import { aggregate } from '../../webview/lib/stats'
import { scrollIntoView, visibleRange } from '../../webview/lib/virtual'
import { composeDraft, toRow, type Row } from '../../webview/types/messages'

const make = (sequence: number, url: string, extra: Partial<Transaction> = {}): Transaction => {
    const u = new URL(url)
    return {
        id: `t${sequence}`,
        sequence,
        timestamp: sequence * 1000,
        method: 'GET',
        url,
        host: u.hostname,
        path: u.pathname + u.search,
        scheme: u.protocol.replace(':', ''),
        client: '127.0.0.1:1',
        state: 'completed',
        status: 200,
        requestHeaders: {},
        responseHeaders: {},
        requestBody: '',
        responseBody: '',
        requestBinary: false,
        responseBinary: false,
        requestBytes: 0,
        responseBytes: 10,
        truncated: false,
        duration: 5,
        tls: u.protocol === 'https:',
        frames: [],
        ...extra
    }
}
const row = (sequence: number, url: string, extra: Partial<Transaction> = {}): Row =>
    toRow(make(sequence, url, extra))
const filters = (patch: Partial<Filters>): Filters => ({ ...defaultFilters, ...patch })

describe('toRow', () => {
    it('projects the table columns and derives media type and protocol flags', () => {
        const r = toRow(
            make(1, 'https://api.example.com/v1/users', {
                responseHeaders: { 'Content-Type': 'application/json; charset=utf-8' },
                responseBody: '{"big":"body"}',
                status: 101,
                httpVersion: '2.0',
                color: 'blue',
                events: [{ id: 'e', time: 0, event: 'message', data: '', lastEventId: '' }]
            })
        )
        expect(r.contentType).toBe('application/json')
        expect(r.websocket).toBe(true)
        expect(r.httpVersion).toBe('2.0')
        expect(r.color).toBe('blue')
        expect(r.events).toBe(1)
        expect(r).not.toHaveProperty('responseBody')
        expect(r).not.toHaveProperty('responseHeaders')
    })
})

describe('composeDraft', () => {
    it('copies method, URL, headers and body from a captured request', () => {
        const draft = composeDraft(
            make(2, 'https://api.example.com/path?query=1', {
                method: 'POST',
                requestHeaders: { 'Content-Type': 'application/json', 'X-Test': 'one' },
                requestBody: '{"a":1}'
            })
        )
        expect(draft).toEqual({
            method: 'POST',
            url: 'https://api.example.com/path?query=1',
            headers: 'Content-Type: application/json\nX-Test: one',
            body: '{"a":1}',
            replayOf: 't2'
        })
    })

    it('leaves a binary body out of the draft', () => {
        const draft = composeDraft(
            make(3, 'https://api.example.com/upload', {
                requestBody: 'AAEC',
                requestBinary: true
            })
        )
        expect(draft.body).toBe('')
    })
})

describe('matches', () => {
    const ok = row(1, 'https://api.example.com/v1/users?page=1')
    const notFound = row(2, 'https://api.example.com/missing', { status: 404 })
    const pending = row(3, 'https://api.example.com/slow', { state: 'pending', status: undefined })
    const failed = row(4, 'https://api.example.com/down', {
        state: 'error',
        status: undefined,
        error: 'ECONNRESET'
    })
    const tunnel = row(5, 'https://cdn.example.com', { scheme: 'connect', method: 'CONNECT' })

    it('searches url, method, status prefix and error text', () => {
        expect(matches(ok, filters({ text: 'users' }))).toBe(true)
        expect(matches(ok, filters({ text: 'get' }))).toBe(true)
        expect(matches(notFound, filters({ text: '40' }))).toBe(true)
        expect(matches(failed, filters({ text: 'econn' }))).toBe(true)
        expect(matches(ok, filters({ text: 'nope' }))).toBe(false)
    })
    it('filters by highlight colour', () => {
        const red = row(20, 'https://api.example.com/a', { color: 'red' })
        const plain = row(21, 'https://api.example.com/b')
        expect(matches(red, filters({ text: 'color:red' }))).toBe(true)
        expect(matches(plain, filters({ text: 'color:red' }))).toBe(false)
        expect(matches(plain, filters({ text: 'color:none' }))).toBe(true)
        expect(matches(red, filters({ text: '-color:red' }))).toBe(false)
    })
    it('applies quick status classes', () => {
        expect(matches(ok, filters({ quick: ['2xx'] }))).toBe(true)
        expect(matches(notFound, filters({ quick: ['2xx'] }))).toBe(false)
        expect(matches(notFound, filters({ quick: ['4xx'] }))).toBe(true)
        expect(matches(pending, filters({ quick: ['pending'] }))).toBe(true)
        expect(matches(failed, filters({ quick: ['error'] }))).toBe(true)
        expect(matches(notFound, filters({ quick: ['error'] }))).toBe(true)
        expect(matches(ok, filters({ quick: ['error'] }))).toBe(false)
    })
    it('applies quick type and protocol filters', () => {
        const jsonRow = row(10, 'https://api.example.com/data', {
            responseHeaders: { 'Content-Type': 'application/json' }
        })
        const jsRow = row(11, 'https://api.example.com/assets/app.js?v=1', {
            responseHeaders: { 'Content-Type': 'application/javascript' }
        })
        const htmlRow = row(12, 'https://example.com/index.html', {
            responseHeaders: { 'Content-Type': 'text/html; charset=utf-8' }
        })
        const wsRow = row(13, 'wss://api.example.com/ws', {
            status: 101,
            scheme: 'wss',
            frames: [
                {
                    id: 'f1',
                    direction: 'receive',
                    binary: false,
                    time: 0,
                    data: 'hello'
                }
            ]
        })

        const htmlErrorRow = row(14, 'https://api.example.com/status/500', {
            status: 500,
            responseHeaders: { 'Content-Type': 'text/html' }
        })
        const redirectRow = row(15, 'https://api.example.com/redirect', {
            status: 302,
            responseHeaders: { 'Content-Type': 'text/html' }
        })
        const optionsRow = row(16, 'https://api.example.com/get', {
            method: 'OPTIONS',
            status: 200,
            responseHeaders: { 'Content-Type': 'text/html' }
        })

        expect(matches(jsonRow, filters({ quick: ['json'] }))).toBe(true)
        expect(matches(jsonRow, filters({ quick: ['js'] }))).toBe(false)
        expect(matches(jsRow, filters({ quick: ['json'] }))).toBe(false)
        expect(matches(jsRow, filters({ quick: ['js'] }))).toBe(true)
        expect(matches(htmlRow, filters({ quick: ['js'] }))).toBe(false)
        expect(matches(htmlRow, filters({ quick: ['html'] }))).toBe(true)
        expect(matches(htmlErrorRow, filters({ quick: ['html'] }))).toBe(false)
        expect(matches(redirectRow, filters({ quick: ['html'] }))).toBe(false)
        expect(matches(optionsRow, filters({ quick: ['html'] }))).toBe(false)
        expect(matches(wsRow, filters({ quick: ['html'] }))).toBe(false)
        expect(matches(wsRow, filters({ quick: ['ws'] }))).toBe(true)
        expect(matches(jsonRow, filters({ quick: ['ws'] }))).toBe(false)
    })
    it('restricts to a host and hides tunnels', () => {
        expect(matches(ok, filters({ host: 'api.example.com' }))).toBe(true)
        expect(matches(tunnel, filters({ host: 'api.example.com' }))).toBe(false)
        expect(matches(tunnel, filters({}))).toBe(true)
        expect(matches(tunnel, filters({ hideTunnels: true }))).toBe(false)
    })
    it('filters to requests matching a clicked host or extension target', () => {
        const subdomain = row(31, 'https://api.example.com/users')
        const root = row(32, 'https://example.com/')
        const image = row(33, 'https://cdn.test/image.png')
        const unrelated = row(34, 'https://other.test/page')

        expect(matches(subdomain, filters({ host: 'example.com', hostTarget: true }))).toBe(true)
        expect(matches(root, filters({ host: '*.example.com', hostTarget: true }))).toBe(true)
        expect(matches(image, filters({ host: '.png', hostTarget: true }))).toBe(true)
        expect(matches(unrelated, filters({ host: '.png', hostTarget: true }))).toBe(false)
        expect(matches(subdomain, filters({ host: 'example.com' }))).toBe(false)
    })
    it('filters requests with ordinary query parameters', () => {
        const withParams = row(29, 'https://api.example.com/data?version=1')
        const withoutParams = row(30, 'https://api.example.com/data')

        expect(withParams.hasParams).toBe(true)
        expect(withoutParams.hasParams).toBe(false)
        expect(matches(withParams, filters({ quick: ['params'] }))).toBe(true)
        expect(matches(withoutParams, filters({ quick: ['params'] }))).toBe(false)
    })
    it('excludes requests with parameters via noparams', () => {
        const withParams = row(31, 'https://api.example.com/data?version=1')
        const withoutParams = row(32, 'https://api.example.com/data')
        expect(matches(withParams, filters({ quick: ['noparams'] }))).toBe(false)
        expect(matches(withoutParams, filters({ quick: ['noparams'] }))).toBe(true)
    })
    it('filters requests by configured target (scope)', () => {
        const onTarget = row(33, 'https://api.example.com/data')
        const offTarget = row(34, 'https://other.test/data')
        expect(matches(onTarget, filters({ scope: ['targets'], targets: ['example.com'] }))).toBe(
            true
        )
        expect(matches(offTarget, filters({ scope: ['targets'], targets: ['example.com'] }))).toBe(
            false
        )
    })
    it('matches an accesscontrol parameter hit against the idor alias', () => {
        const idor = row(35, 'https://example.com/x?admin=1')
        const sqli = row(36, 'https://example.com/y?page=1')
        expect(matches(idor, filters({ quick: ['interesting:idor'] }))).toBe(true)
        expect(matches(sqli, filters({ quick: ['interesting:idor'] }))).toBe(false)
        expect(matches(sqli, filters({ quick: ['interesting:sqli'] }))).toBe(true)
    })
    it('reports whether filters are active', () => {
        expect(isFiltered(filters({}))).toBe(false)
        expect(isFiltered(filters({ quick: ['json'] }))).toBe(true)
        expect(isFiltered(filters({ quick: ['js'] }))).toBe(true)
        expect(isFiltered(filters({ quick: ['html'] }))).toBe(true)
        expect(isFiltered(filters({ quick: ['ws'] }))).toBe(true)
        expect(isFiltered(filters({ quick: ['params'] }))).toBe(true)
    })
})

describe('scope filter', () => {
    const api = row(8, 'https://api.example.com/v1/users')
    const oobRow = row(6, 'https://oob.example.com/callback')
    const cdn = row(7, 'https://cdn.example.com/app.js')
    const targets = ['api.example.com']
    const oobHosts = ['oob.example.com']

    it('All (empty scope) matches everything', () => {
        expect(matches(api, filters({ scope: [] }))).toBe(true)
        expect(matches(cdn, filters({ scope: [] }))).toBe(true)
    })

    it('Targets keeps only requests matching the configured targets', () => {
        expect(matches(api, filters({ scope: ['targets'], targets }))).toBe(true)
        expect(matches(cdn, filters({ scope: ['targets'], targets }))).toBe(false)
    })

    it('OOB keeps only requests to or naming the OOB endpoint', () => {
        expect(matches(oobRow, filters({ scope: ['oob'] }), [], undefined, oobHosts)).toBe(true)
        expect(matches(api, filters({ scope: ['oob'] }), [], undefined, oobHosts)).toBe(false)
    })

    it('combines scopes with OR', () => {
        expect(
            matches(api, filters({ scope: ['targets', 'oob'], targets }), [], undefined, oobHosts)
        ).toBe(true)
        expect(
            matches(
                oobRow,
                filters({ scope: ['targets', 'oob'], targets }),
                [],
                undefined,
                oobHosts
            )
        ).toBe(true)
        expect(
            matches(cdn, filters({ scope: ['targets', 'oob'], targets }), [], undefined, oobHosts)
        ).toBe(false)
    })

    it('treats OOB with no endpoint as matching nothing', () => {
        expect(matches(oobRow, filters({ scope: ['oob'] }))).toBe(false)
    })

    it('counts an active scope as a filter', () => {
        expect(isFiltered(filters({ scope: ['targets'], targets }))).toBe(true)
        expect(isFiltered(filters({ scope: [] }))).toBe(false)
    })
})

describe('quickFilters and media type helpers', () => {
    it('defines the complete list of quick filters', () => {
        expect(quickFilters).toEqual([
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
        ])
    })

    describe('isJsRow', () => {
        it('matches javascript content-types and script extensions', () => {
            expect(isJsRow(row(1, 'https://cdn.example.com/app.js'))).toBe(true)
            expect(isJsRow(row(2, 'https://cdn.example.com/module.mjs?v=2'))).toBe(true)
            expect(isJsRow(row(3, 'https://cdn.example.com/common.cjs'))).toBe(true)
            expect(isJsRow(row(4, 'https://cdn.example.com/component.tsx'))).toBe(true)
            expect(
                isJsRow(
                    row(5, 'https://api.example.com/bundle', {
                        responseHeaders: { 'content-type': 'application/javascript; charset=utf-8' }
                    })
                )
            ).toBe(true)
            expect(
                isJsRow(
                    row(6, 'https://api.example.com/bundle', {
                        responseHeaders: { 'content-type': 'text/javascript' }
                    })
                )
            ).toBe(true)
            expect(
                isJsRow(
                    row(7, 'https://api.example.com/bundle', {
                        responseHeaders: { 'content-type': 'application/ecmascript' }
                    })
                )
            ).toBe(true)
        })

        it('strictly excludes json and other media types', () => {
            expect(
                isJsRow(
                    row(8, 'https://api.example.com/data', {
                        responseHeaders: { 'content-type': 'application/json' }
                    })
                )
            ).toBe(false)
            expect(isJsRow(row(9, 'https://api.example.com/data.json'))).toBe(false)
            expect(
                isJsRow(
                    row(10, 'https://example.com/page.html', {
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(false)
        })
    })

    describe('isHtmlRow', () => {
        it('matches valid HTML documents and html urls', () => {
            expect(
                isHtmlRow(
                    row(1, 'https://example.com/', {
                        status: 200,
                        responseHeaders: { 'content-type': 'text/html; charset=utf-8' }
                    })
                )
            ).toBe(true)
            expect(isHtmlRow(row(2, 'https://example.com/about.html'))).toBe(true)
            expect(isHtmlRow(row(3, 'https://example.com/doc.htm?ref=1'))).toBe(true)
            expect(
                isHtmlRow(
                    row(4, 'https://httpbin.org/html', {
                        status: 200,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(true)
            expect(
                isHtmlRow(
                    row(5, 'https://example.com/cache', {
                        status: 304,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(true)
        })

        it('excludes 4xx/5xx error pages, 3xx redirects, preflight and tunnel requests', () => {
            expect(
                isHtmlRow(
                    row(6, 'https://api.example.com/status/404', {
                        status: 404,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(false)
            expect(
                isHtmlRow(
                    row(7, 'https://api.example.com/status/500', {
                        status: 500,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(false)
            expect(
                isHtmlRow(
                    row(8, 'https://api.example.com/redirect', {
                        status: 302,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(false)
            expect(
                isHtmlRow(
                    row(9, 'https://api.example.com/preflight', {
                        method: 'OPTIONS',
                        status: 200,
                        responseHeaders: { 'content-type': 'text/html' }
                    })
                )
            ).toBe(false)
            expect(
                isHtmlRow(
                    row(10, 'https://tunnel.example.com', {
                        scheme: 'connect',
                        method: 'CONNECT'
                    })
                )
            ).toBe(false)
        })
    })

    describe('isJsonRow', () => {
        it('matches application/json and .json urls', () => {
            expect(
                isJsonRow(
                    row(1, 'https://api.example.com/items', {
                        responseHeaders: { 'content-type': 'application/json' }
                    })
                )
            ).toBe(true)
            expect(
                isJsonRow(
                    row(2, 'https://api.example.com/problem', {
                        responseHeaders: { 'content-type': 'application/problem+json' }
                    })
                )
            ).toBe(true)
            expect(isJsonRow(row(3, 'https://api.example.com/schema.json'))).toBe(true)
            expect(isJsonRow(row(4, 'https://example.com/app.js'))).toBe(false)
        })
    })
})

describe('sortRows', () => {
    const rows = [
        row(1, 'https://b.example.com/x', { responseBytes: 30, httpVersion: '2.0' }),
        row(2, 'https://a.example.com/y', { responseBytes: 10, httpVersion: '1.1' }),
        row(3, 'https://a.example.com/z', { responseBytes: 10, httpVersion: '3.0' })
    ]
    it('defaults to capture order and keeps it for ties', () => {
        expect(sortRows(rows, defaultSort).map((r) => r.id)).toEqual(['t1', 't2', 't3'])
        expect(
            sortRows(rows, { column: 'responseBytes', ascending: false }).map((r) => r.id)
        ).toEqual(['t1', 't2', 't3'])
        expect(sortRows(rows, { column: 'url', ascending: true }).map((r) => r.id)).toEqual([
            't2',
            't3',
            't1'
        ])
        expect(sortRows(rows, { column: 'httpVersion', ascending: true }).map((r) => r.id)).toEqual(
            ['t2', 't1', 't3']
        )
    })
    it('toggles direction on the same column and starts sizes descending', () => {
        expect(toggleSort(defaultSort, 'timestamp')).toEqual({
            column: 'timestamp',
            ascending: false
        })
        expect(toggleSort(defaultSort, 'responseBytes')).toEqual({
            column: 'responseBytes',
            ascending: false
        })
        expect(toggleSort(defaultSort, 'url')).toEqual({ column: 'url', ascending: true })
    })
})

describe('virtual', () => {
    it('windows rows around the viewport with overscan', () => {
        expect(visibleRange(0, 220, 1000, 22, 2)).toEqual({
            start: 0,
            end: 12,
            top: 0,
            bottom: 21736
        })
        const mid = visibleRange(2200, 220, 1000, 22, 2)
        expect(mid.start).toBe(98)
        expect(mid.end).toBe(112)
        expect(mid.top).toBe(98 * 22)
        expect(mid.bottom).toBe((1000 - 112) * 22)
        expect(visibleRange(0, 220, 0, 22)).toEqual({ start: 0, end: 0, top: 0, bottom: 0 })
        expect(visibleRange(99999, 220, 10, 22, 0).end).toBe(10)
    })
    it('scrolls the least distance to reveal a row', () => {
        expect(scrollIntoView(0, 220, 5, 22)).toBe(0)
        expect(scrollIntoView(0, 220, 20, 22)).toBe(21 * 22 - 220)
        expect(scrollIntoView(1000, 220, 3, 22)).toBe(66)
    })
})

describe('tokenize', () => {
    it('labels keys, strings, numbers, literals and punctuation', () => {
        const kinds = tokenize('{\n  "a": "x\\"y",\n  "n": -1.5e3,\n  "t": true,\n  "z": null\n}')
            .filter((t) => t.kind !== 'space' && t.kind !== 'punct')
            .map((t) => `${t.kind}:${t.text}`)
        expect(kinds).toEqual([
            'key:"a"',
            'string:"x\\"y"',
            'key:"n"',
            'number:-1.5e3',
            'key:"t"',
            'boolean:true',
            'key:"z"',
            'null:null'
        ])
    })
    it('round-trips the input text', () => {
        const text = '[{"k": [1, 2, {"deep": false}]}, "s"]'
        expect(
            tokenize(text)
                .map((t) => t.text)
                .join('')
        ).toBe(text)
    })
})

describe('query language', () => {
    const rows = [
        row(1, 'http://api.example.com/v1/users', { status: 200, duration: 20 }),
        row(2, 'https://api.example.com/v1/users', {
            method: 'POST',
            status: 500,
            duration: 800,
            responseBytes: 20480,
            rules: ['tweak']
        }),
        row(3, 'https://cdn.example.com/logo.png', {
            responseHeaders: { 'content-type': 'image/png' },
            httpVersion: '2.0'
        }),
        row(4, 'https://api.example.com/v1/held', {
            state: 'pending',
            status: undefined,
            paused: 'request'
        })
    ]
    const run = (text: string, remote?: Set<string>) => {
        const terms = parseQuery(text)
        return rows
            .filter((r) => matches(r, filters({ text }), terms, remote))
            .map((r) => r.sequence)
    }
    it('parses keys, operators, quotes and negation', () => {
        expect(parseQuery('status:5xx -method:post body:"not found" size>10k')).toEqual([
            { key: 'status', op: '=', value: '5xx', negate: false },
            { key: 'method', op: '=', value: 'post', negate: true },
            { key: 'body', op: '=', value: 'not found', negate: false },
            { key: 'size', op: '>', value: '10k', negate: false }
        ])
        expect(parseQuery('foo:bar -baz "a b"')).toEqual([
            { key: 'text', op: '=', value: 'foo:bar', negate: false },
            { key: 'text', op: '=', value: 'baz', negate: true },
            { key: 'text', op: '=', value: 'a b', negate: false }
        ])
        expect(parseQuery('http://example.com/api')).toEqual([
            { key: 'text', op: '=', value: 'http://example.com/api', negate: false }
        ])
    })
    it('filters by status, method, host, type, proto, size and duration', () => {
        expect(run('status:5xx')).toEqual([2])
        expect(run('-status:2xx')).toEqual([2, 4])
        expect(run('status:paused')).toEqual([4])
        expect(run('method:post,put')).toEqual([2])
        expect(run('host:cdn')).toEqual([3])
        expect(run('host:*.example.com path:/v1/*')).toEqual([1, 2, 4])
        expect(run('type:image')).toEqual([3])
        expect(run('proto:h2')).toEqual([3])
        expect(run('version:2.0')).toEqual([3])
        expect(run('protocol:2.0')).toEqual([3])
        expect(run('http://api.example.com/v1/users')).toEqual([1])
        expect(run('url:http://api.example.com/v1/users')).toEqual([1])
        expect(run('https://cdn.example.com/logo.png')).toEqual([3])
        expect(run('size>10k')).toEqual([2])
        expect(run('dur>500')).toEqual([2])
        expect(run('dur<100')).toEqual([1, 3])
        expect(run('rule:any')).toEqual([2])
        expect(run('users -method:post')).toEqual([1])
    })
    it('evaluates type:js, type:html, type:json, and type:ws in query strings', () => {
        const mediaRows = [
            row(10, 'https://example.com/api/users', {
                responseHeaders: { 'content-type': 'application/json' }
            }),
            row(20, 'https://example.com/app.js', {
                responseHeaders: { 'content-type': 'application/javascript' }
            }),
            row(30, 'https://example.com/index.html', {
                status: 200,
                responseHeaders: { 'content-type': 'text/html' }
            }),
            row(40, 'wss://example.com/live', {
                status: 101
            })
        ]
        const evalQuery = (text: string) => {
            const terms = parseQuery(text)
            return mediaRows
                .filter((r) => matches(r, filters({ text }), terms))
                .map((r) => r.sequence)
        }
        expect(evalQuery('type:json')).toEqual([10])
        expect(evalQuery('type:js')).toEqual([20])
        expect(evalQuery('type:html')).toEqual([30])
        expect(evalQuery('type:ws')).toEqual([40])
        expect(evalQuery('js')).toEqual([20])
        expect(evalQuery('html')).toEqual([30])
        expect(evalQuery('ws')).toEqual([40])
    })
    it('joins host-evaluated terms by id', () => {
        expect(run('body:x')).toEqual([1, 2, 3, 4])
        expect(run('body:x', new Set(['t2', 't3']))).toEqual([2, 3])
        expect(run('body:x status:5xx', new Set(['t2', 't3']))).toEqual([2])
        expect(remoteQuery(parseQuery('status:5xx -body:"a b" header:x=1'))).toBe(
            '-body="a b" header="x=1"'
        )
    })
})

describe('host-side search', () => {
    const items = [
        make(1, 'https://a/x', {
            requestHeaders: { authorization: 'Bearer abc' },
            responseBody: '{"error":"not found"}'
        }),
        make(2, 'https://a/y', { requestBody: 'hello', responseHeaders: { 'x-id': '42' } })
    ]
    it('matches bodies and headers, honouring negation', () => {
        expect(searchTransactions(items, 'body:"not found"')).toEqual(['t1'])
        expect(searchTransactions(items, 'header:authorization')).toEqual(['t1'])
        expect(searchTransactions(items, 'header:x-id=42')).toEqual(['t2'])
        expect(searchTransactions(items, '-body:hello')).toEqual(['t1'])
        expect(searchTransactions(items, 'req:hello')).toEqual(['t2'])
        expect(searchTransactions(items, 'res:error')).toEqual(['t1'])
        expect(searchTransactions(items, 'status:200')).toEqual([])
    })
})

describe('statistics', () => {
    it('aggregates per host and ranks slow and large responses', () => {
        const s = aggregate([
            row(1, 'https://a/1', { duration: 10, responseBytes: 100 }),
            row(2, 'https://a/2', { duration: 30, status: 500, responseBytes: 5000 }),
            row(3, 'https://b/1', { state: 'pending', status: undefined, duration: 0 })
        ])
        expect(s.requests).toBe(3)
        expect(s.errors).toBe(1)
        expect(s.hosts.map((h) => [h.host, h.requests, h.errors, h.max])).toEqual([
            ['a', 2, 1, 30],
            ['b', 1, 0, 0]
        ])
        expect(s.slowest.map((r) => r.sequence)).toEqual([2, 1])
        expect(s.largest[0].sequence).toBe(2)
    })
})

describe('body helpers', () => {
    it('decodes JWTs found in headers', () => {
        const header = base64urlEncode(JSON.stringify({ alg: 'HS256' }))
        const payload = base64urlEncode(JSON.stringify({ sub: '1', exp: 1700000000 }))
        const token = `${header}.${payload}.sig`
        const [jwt] = findJwts({ Authorization: `Bearer ${token}` })
        expect(jwt.source).toBe('Authorization')
        expect(jwt.header).toEqual({ alg: 'HS256' })
        expect(jwt.payload).toEqual({ sub: '1', exp: 1700000000 })
        expect(jwt.expires).toBe(1700000000)
        expect(jwt.token).toBe(token)
        expect(findJwts({ cookie: 'a=b' })).toEqual([])
    })

    it.each(['1e309', '-1e309', '1e308', '8640000000001'])(
        'ignores out-of-range JWT times (%s) while retaining the decoded payload',
        (number) => {
            const payload = `{"exp":${number},"nbf":${number},"iat":${number},"sub":"user"}`
            const token = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(payload).toString('base64url')}.`
            const [jwt] = findJwts({ Authorization: `Bearer ${token}` })
            expect(jwt.payload).toEqual(JSON.parse(payload))
            expect(jwt.expires).toBeUndefined()
            expect(jwt.notBefore).toBeUndefined()
            expect(jwt.issuedAt).toBeUndefined()
            expect(jwtClaims(jwt.payload, {})).toEqual([
                { name: 'sub', label: 'sub', value: 'user' }
            ])
        }
    )

    it('handles non-finite relative times without throwing', () => {
        for (const at of [Infinity, -Infinity, NaN, 1e308]) expect(relativeTime(at)).toBe('')
    })

    it('summarises the registered JWT claims and their times', () => {
        const labels = {
            iss: 'Issuer',
            sub: 'Subject',
            aud: 'Audience',
            iat: 'Issued',
            nbf: 'Not before',
            exp: 'Expires'
        }
        const claims = jwtClaims(
            {
                iss: 'https://auth.example.com',
                sub: 'user-1',
                aud: ['a.example.com', 'b.example.com'],
                exp: 1700000000,
                scope: 'read'
            },
            labels
        )
        // Registered claims only, in RFC 7519 order, with `aud` arrays joined.
        expect(claims.map((c) => c.name)).toEqual(['iss', 'sub', 'aud', 'exp'])
        expect(claims[2]).toMatchObject({
            label: 'Audience',
            value: 'a.example.com, b.example.com'
        })
        expect(claims[3].value).toBe(formatTime(1700000000 * 1000))
        expect(jwtClaims('not an object', labels)).toEqual([])
    })

    it('formats claim times relative to now', () => {
        const now = 1700000000000
        expect(relativeTime(1700000000 + 3600, now)).toMatch(/hour/)
        expect(relativeTime(1700000000 - 7200, now)).toMatch(/hour/)
        expect(relativeTime(1700000000 + 30, now)).toMatch(/second/)
        expect(relativeTime(1700000000 - 86400 * 3, now)).toMatch(/day/)
    })
    it('parses multipart form fields', () => {
        const body =
            '--B\r\nContent-Disposition: form-data; name="a"\r\n\r\nhello\r\n' +
            '--B\r\nContent-Disposition: form-data; name="f"; filename="x.png"\r\nContent-Type: image/png\r\n\r\nPNG\r\n--B--\r\n'
        expect(
            formFields({ 'content-type': 'multipart/form-data; boundary=B' }, body, false)
        ).toEqual([
            { name: 'a', value: 'hello' },
            { name: 'f', value: 'x.png (image/png, 3 bytes)' }
        ])
    })
    it('indents markup and recognises images', () => {
        expect(prettyMarkup('<a><b>1</b><c/></a>')).toBe('<a>\n  <b>1</b>\n  <c/>\n</a>')
        expect(imageType({ 'content-type': 'image/png' })).toBe('image/png')
        expect(imageType({ 'content-type': 'text/html' })).toBeUndefined()
        expect(isMarkup({ 'content-type': 'application/xml' }, '')).toBe(true)
        expect(isMarkup({}, '<html>')).toBe(true)
        expect(isMarkup({}, '{}')).toBe(false)
    })
    it('formats HTTP protocol versions', () => {
        expect(formatHttpVersion('1.1')).toBe('HTTP/1.1')
        expect(formatHttpVersion('2.0')).toBe('HTTP/2.0')
        expect(formatHttpVersion('3.0')).toBe('HTTP/3.0')
        expect(formatHttpVersion('HTTP/1.1')).toBe('HTTP/1.1')
        expect(formatHttpVersion(undefined)).toBe('')
        expect(formatHttpVersion('')).toBe('')
    })
})
