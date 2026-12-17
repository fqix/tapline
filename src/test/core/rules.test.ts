import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import zlib from 'node:zlib'
import { Engine } from '../../core/engine'
import { applyHeaderEdits, decodeBody, remapUrl, setHeader } from '../../core/rules'
import { matchesRequest, matchWildcard, ruleMatches, type Rule } from '../../shared/model'
import { CORE, httpServer, settled, startEngine, viaProxy } from '../helpers/helpers'

describe('rule matching', () => {
    it('matches wildcards anywhere in the URL, case-insensitively', () => {
        expect(matchWildcard('*', 'http://a/b')).toBe(true)
        expect(matchWildcard('', 'http://a/b')).toBe(true)
        expect(matchWildcard('http://a/*', 'http://a/b/c')).toBe(true)
        expect(matchWildcard('*/api/*', 'https://x.example.com/api/users')).toBe(true)
        expect(matchWildcard('*.json', 'https://x/data.JSON')).toBe(true)
        expect(matchWildcard('*/users', 'https://x/api/users?x=1')).toBe(false)
    })
    it('treats a pattern without wildcards as a prefix', () => {
        expect(matchWildcard('https://api.example.com', 'https://api.example.com/v1')).toBe(true)
        expect(matchWildcard('https://api.example.com/v2', 'https://api.example.com/v1')).toBe(
            false
        )
    })
    it('filters by method list', () => {
        const rule = { url: '*', method: 'post, put' }
        expect(ruleMatches(rule, 'POST', 'http://x')).toBe(true)
        expect(ruleMatches(rule, 'PUT', 'http://x')).toBe(true)
        expect(ruleMatches(rule, 'GET', 'http://x')).toBe(false)
        expect(ruleMatches({ url: '*', method: '' }, 'GET', 'http://x')).toBe(true)
    })
    it('matches request headers and query parameters', () => {
        const url = 'https://api.example.com/v1/items?debug=&tag=a&tag=b&id=10'
        const headers = { 'X-Env': 'staging', Authorization: 'Bearer abc', accept: ['a/b', 'c/d'] }
        const ok = (match: Parameters<typeof matchesRequest>[0]) =>
            matchesRequest(match, url, headers)
        expect(ok(undefined)).toBe(true)
        expect(ok({})).toBe(true)
        // Names are case-insensitive, values exact unless they hold a wildcard.
        expect(ok({ headers: { 'x-env': 'staging' } })).toBe(true)
        expect(ok({ headers: { 'x-env': 'stag' } })).toBe(false)
        expect(ok({ headers: { 'x-env': 'STAGING' } })).toBe(false)
        expect(ok({ headers: { authorization: 'bearer *' } })).toBe(true)
        expect(ok({ headers: { accept: 'c/d' } })).toBe(true)
        // An empty value asks for presence only.
        expect(ok({ headers: { authorization: '' } })).toBe(true)
        expect(ok({ headers: { 'x-missing': '' } })).toBe(false)
        expect(ok({ query: { debug: '' } })).toBe(true)
        expect(ok({ query: { id: '1' } })).toBe(false)
        expect(ok({ query: { id: '1*' } })).toBe(true)
        expect(ok({ query: { tag: 'b' } })).toBe(true)
        expect(ok({ query: { Tag: 'b' } })).toBe(false)
        // Every condition has to hold.
        expect(ok({ headers: { 'x-env': 'staging' }, query: { tag: 'c' } })).toBe(false)
        expect(matchesRequest({ query: { a: '' } }, 'not a url', {})).toBe(false)
    })
})

describe('rule helpers', () => {
    it('edits headers case-insensitively and removes with null', () => {
        const headers = { 'Content-Type': 'text/plain', 'X-Old': '1' }
        applyHeaderEdits(headers, {
            'content-type': 'application/json',
            'x-old': null,
            'X-New': 'n'
        })
        expect(headers).toEqual({ 'Content-Type': 'application/json', 'X-New': 'n' })
        setHeader(headers, 'x-new', null)
        expect(headers).toEqual({ 'Content-Type': 'application/json' })
    })
    it('remaps the origin and keeps path and query', () => {
        expect(remapUrl('https://api.example.com/v1/users?x=1', 'http://localhost:8080')).toBe(
            'http://localhost:8080/v1/users?x=1'
        )
        expect(remapUrl('https://a/v1', 'https://b/prefix/')).toBe('https://b/prefix/v1')
        expect(remapUrl('http://a/v1', 'localhost:3000')).toBe('http://localhost:3000/v1')
    })
    it('decodes gzip, deflate and brotli bodies, tolerating truncation', () => {
        const text = Buffer.from('hello '.repeat(1000))
        expect(decodeBody(zlib.gzipSync(text), 'gzip')).toEqual({ bytes: text, encoding: 'gzip' })
        expect(decodeBody(zlib.deflateSync(text), 'deflate').bytes).toEqual(text)
        expect(decodeBody(zlib.brotliCompressSync(text), 'br').bytes).toEqual(text)
        const cut = decodeBody(zlib.gzipSync(text).subarray(0, 40), 'gzip')
        expect(cut.encoding).toBe('gzip')
        expect(cut.bytes.length).toBeGreaterThan(0)
        expect(decodeBody(text, 'gzip')).toEqual({ bytes: text })
        expect(decodeBody(text, undefined)).toEqual({ bytes: text })
    })
})

const describeCore = existsSync(CORE) ? describe : describe.skip

describeCore('interception rules with the bundled core', () => {
    let engine: Engine
    let origin: Awaited<ReturnType<typeof httpServer>>
    let mirror: Awaited<ReturnType<typeof httpServer>>
    const directory = mkdtempSync(join(tmpdir(), 'tapline-rules-'))

    const echo = (name: string) =>
        httpServer((req, res) => {
            const chunks: Buffer[] = []
            req.on('data', (c) => chunks.push(c))
            req.on('end', () => {
                const body = Buffer.concat(chunks).toString()
                if (req.url === '/gzip') {
                    res.writeHead(200, {
                        'content-type': 'application/json',
                        'content-encoding': 'gzip'
                    })
                    res.end(zlib.gzipSync(JSON.stringify({ server: name, compressed: true })))
                    return
                }
                res.writeHead(200, { 'content-type': 'application/json', 'x-server': name })
                res.end(
                    JSON.stringify({
                        server: name,
                        method: req.method,
                        url: req.url,
                        body,
                        headers: req.headers
                    })
                )
            })
        })

    type Draft = { [K in Rule['kind']]: Omit<Extract<Rule, { kind: K }>, 'enabled'> }[Rule['kind']]
    const rule = (r: Draft & { enabled?: boolean }): Rule => ({ enabled: true, ...r }) as Rule
    const use = (...rules: Rule[]) => {
        engine.settings.rules = rules
    }

    beforeAll(async () => {
        origin = await echo('origin')
        mirror = await echo('mirror')
        engine = await startEngine()
    }, 60000)
    afterAll(async () => {
        await engine?.stop()
        origin?.server.close()
        mirror?.server.close()
    })

    it('blocks matching requests locally', async () => {
        use(rule({ id: 'b', kind: 'block', name: 'no-admin', url: '*/admin*' }))
        const url = `http://127.0.0.1:${origin.port}/admin/users`
        const reply = await viaProxy(engine.settings.port, url)
        expect(reply.status).toBe(403)
        expect(reply.body).toContain('no-admin')
        const t = await settled(engine, (t) => t.url === url)
        expect(t.local).toBe(true)
        expect(t.status).toBe(403)
        expect(t.rules).toEqual(['no-admin'])
        expect(t.state).toBe('completed')
        // Unmatched URLs still reach the server.
        const ok = await viaProxy(engine.settings.port, `http://127.0.0.1:${origin.port}/public`)
        expect(JSON.parse(ok.body).server).toBe('origin')
    })

    it('serves a local file or inline body instead of the server', async () => {
        const file = join(directory, 'users.json')
        writeFileSync(file, '[{"id":1}]')
        use(
            rule({ id: 'f', kind: 'mapLocal', url: '*/users.json', file }),
            rule({
                id: 'i',
                kind: 'mapLocal',
                url: '*/inline',
                body: '{"mock":true}',
                status: 201
            })
        )
        const fromFile = await viaProxy(
            engine.settings.port,
            `http://127.0.0.1:${origin.port}/users.json`
        )
        expect(fromFile.status).toBe(200)
        expect(fromFile.body).toBe('[{"id":1}]')
        const inline = await viaProxy(
            engine.settings.port,
            `http://127.0.0.1:${origin.port}/inline`
        )
        expect(inline.status).toBe(201)
        expect(JSON.parse(inline.body)).toEqual({ mock: true })
        const t = await settled(engine, (t) => t.path === '/inline')
        expect(t.responseHeaders['content-type']).toBe('application/json')
        expect(t.responseBody).toBe('{"mock":true}')
        expect(t.local).toBe(true)
    })

    it('answers 404 locally when the mapped file is missing', async () => {
        use(rule({ id: 'm', kind: 'mapLocal', url: '*/missing', file: join(directory, 'nope') }))
        const reply = await viaProxy(
            engine.settings.port,
            `http://127.0.0.1:${origin.port}/missing`
        )
        expect(reply.status).toBe(404)
    })

    it('maps a request to another origin', async () => {
        use(
            rule({
                id: 'r',
                kind: 'mapRemote',
                url: `http://127.0.0.1:${origin.port}/*`,
                to: `http://127.0.0.1:${mirror.port}`
            })
        )
        const url = `http://127.0.0.1:${origin.port}/api/x?y=1`
        const reply = await viaProxy(engine.settings.port, url)
        const parsed = JSON.parse(reply.body)
        expect(parsed.server).toBe('mirror')
        expect(parsed.url).toBe('/api/x?y=1')
        expect(parsed.headers.host).toBe(`127.0.0.1:${mirror.port}`)
        const t = await settled(engine, (t) => t.url === url)
        expect(t.upstreamUrl).toBe(`http://127.0.0.1:${mirror.port}/api/x?y=1`)
        expect(t.rules).toEqual(['mapRemote'])
    })

    it('rewrites request headers, body and the response', async () => {
        use(
            rule({
                id: 'w',
                kind: 'rewrite',
                name: 'tweak',
                url: '*/rewrite',
                request: {
                    headers: { 'x-added': 'yes', 'x-drop': null },
                    bodyReplace: { pattern: 'world', replacement: 'tapline' }
                },
                response: {
                    status: 418,
                    headers: { 'x-server': 'rewritten' },
                    bodyReplace: { pattern: '"server":"origin"', replacement: '"server":"edited"' }
                }
            })
        )
        const url = `http://127.0.0.1:${origin.port}/rewrite`
        const reply = await viaProxy(
            engine.settings.port,
            url,
            { method: 'POST', headers: { 'x-drop': '1', 'content-type': 'text/plain' } },
            'hello world'
        )
        expect(reply.status).toBe(418)
        const parsed = JSON.parse(reply.body)
        expect(parsed.server).toBe('edited')
        expect(parsed.body).toBe('hello tapline')
        expect(parsed.headers['x-added']).toBe('yes')
        expect(parsed.headers['x-drop']).toBeUndefined()
        expect(parsed.headers['content-length']).toBe('13')
        const t = await settled(engine, (t) => t.url === url)
        expect(t.requestBody).toBe('hello tapline')
        expect(t.requestHeaders['x-added']).toBe('yes')
        expect(t.status).toBe(418)
        expect(t.responseHeaders['x-server']).toBe('rewritten')
        expect(JSON.parse(t.responseBody).server).toBe('edited')
        expect(t.rules).toEqual(['tweak', 'tweak'])
    })

    it('replaces a whole response body', async () => {
        use(
            rule({
                id: 'rb',
                kind: 'rewrite',
                url: '*/whole',
                response: { body: 'replaced', headers: { 'content-type': 'text/plain' } }
            })
        )
        const reply = await viaProxy(engine.settings.port, `http://127.0.0.1:${origin.port}/whole`)
        expect(reply.body).toBe('replaced')
    })

    it('decodes gzip responses for the record and rewrites them plain', async () => {
        use()
        const url = `http://127.0.0.1:${origin.port}/gzip`
        await viaProxy(engine.settings.port, url)
        const t = await settled(engine, (t) => t.url === url && !t.rules)
        expect(t.responseEncoding).toBe('gzip')
        expect(JSON.parse(t.responseBody)).toEqual({ server: 'origin', compressed: true })
        use(
            rule({
                id: 'gz',
                kind: 'rewrite',
                url: '*/gzip',
                response: { bodyReplace: { pattern: 'true', replacement: 'false' } }
            })
        )
        const reply = await viaProxy(engine.settings.port, url)
        expect(JSON.parse(reply.body).compressed).toBe(false)
        const edited = await settled(engine, (t) => t.url === url && !!t.rules)
        expect(edited.responseHeaders['content-encoding']).toBeUndefined()
        expect(edited.responseEncoding).toBeUndefined()
    })

    it('adds latency and limits bandwidth', async () => {
        use(rule({ id: 't', kind: 'throttle', url: '*/slow', latencyMs: 300, kbps: 64 }))
        const started = Date.now()
        const reply = await viaProxy(
            engine.settings.port,
            `http://127.0.0.1:${origin.port}/slow`,
            { method: 'POST' },
            'x'.repeat(4000)
        )
        // 4000 bytes at 64 kbps ≈ 500 ms in each direction, plus 300 ms latency.
        expect(Date.now() - started).toBeGreaterThanOrEqual(700)
        expect(JSON.parse(reply.body).body.length).toBe(4000)
    })

    it('holds a request at a breakpoint until it is resumed with edits', async () => {
        use(rule({ id: 'bp', kind: 'breakpoint', url: '*/held*', request: true, response: true }))
        const url = `http://127.0.0.1:${origin.port}/held?x=1`
        const paused = new Promise<string>((resolve) => {
            const listener = (event: {
                type: string
                transaction?: { id: string; paused?: string; url: string }
            }) => {
                if (event.type === 'transaction' && event.transaction?.paused === 'request') {
                    engine.off('event', listener)
                    resolve(event.transaction.id)
                }
            }
            engine.on('event', listener)
        })
        const reply = viaProxy(
            engine.settings.port,
            url,
            { method: 'POST', headers: { 'x-a': '1' } },
            'original'
        )
        const id = await paused
        const held = engine.transactions.get(id)!
        expect(held.requestBody).toBe('original')
        expect(held.state).toBe('pending')
        engine.resume(id, {
            url: `http://127.0.0.1:${origin.port}/held-edited`,
            headers: { ...held.requestHeaders, 'x-a': '2' },
            body: 'edited'
        })
        // The response breakpoint fires next.
        const pausedResponse = new Promise<void>((resolve) => {
            const listener = (event: {
                type: string
                transaction?: { id: string; paused?: string }
            }) => {
                if (
                    event.type === 'transaction' &&
                    event.transaction?.id === id &&
                    event.transaction.paused === 'response'
                ) {
                    engine.off('event', listener)
                    resolve()
                }
            }
            engine.on('event', listener)
        })
        await pausedResponse
        expect(engine.transactions.get(id)!.status).toBe(200)
        engine.resume(id, { status: 202, body: '{"edited":"response"}' })
        const result = await reply
        expect(result.status).toBe(202)
        expect(JSON.parse(result.body)).toEqual({ edited: 'response' })
        const t = await settled(engine, (t) => t.id === id)
        expect(t.upstreamUrl).toBe(`http://127.0.0.1:${origin.port}/held-edited`)
        expect(t.requestBody).toBe('edited')
        expect(t.requestHeaders['x-a']).toBe('2')
        expect(t.paused).toBeUndefined()
        expect(t.rules).toEqual(['breakpoint', 'breakpoint'])
    })

    /** Id of the next transaction a breakpoint holds on that side. */
    const pausedAt = (side: 'request' | 'response') =>
        new Promise<string>((resolve) => {
            const listener = (event: {
                type: string
                transaction?: { id: string; paused?: string }
            }) => {
                if (event.type !== 'transaction' || event.transaction?.paused !== side) return
                engine.off('event', listener)
                resolve(event.transaction.id)
            }
            engine.on('event', listener)
        })

    it('edits headers of a held response without merging repeated ones', async () => {
        const cookies = await httpServer((_req, res) => {
            res.setHeader('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/'])
            res.setHeader('X-Old', '1')
            res.end('ok')
        })
        try {
            use(rule({ id: 'bp', kind: 'breakpoint', url: '*/cookies*', response: true }))
            const url = `http://127.0.0.1:${cookies.port}/cookies`
            const held = pausedAt('response')
            const reply = new Promise<http.IncomingMessage>((resolve, reject) => {
                http.request(
                    {
                        host: '127.0.0.1',
                        port: engine.settings.port,
                        path: url,
                        headers: { host: new URL(url).host }
                    },
                    (response) => response.resume().on('end', () => resolve(response))
                )
                    .on('error', reject)
                    .end()
            })
            const id = await held
            // The record shows them merged, so a full header set built from it would too.
            const recorded = Object.entries(engine.transactions.get(id)!.responseHeaders).find(
                ([name]) => name.toLowerCase() === 'set-cookie'
            )
            expect(recorded?.[1]).toBe('a=1; Path=/, b=2; Path=/')
            engine.resume(id, { headerEdits: { 'X-Debug': '1', 'x-old': null } })
            const response = await reply
            expect(response.headers['set-cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/'])
            expect(response.headers['x-debug']).toBe('1')
            expect(response.headers['x-old']).toBeUndefined()
        } finally {
            cookies.server.close()
        }
    })

    it('hands a composed request back while a breakpoint holds it, on request', async () => {
        use(rule({ id: 'bp', kind: 'breakpoint', url: '*/composed*', request: true }))
        const request = {
            url: `http://127.0.0.1:${origin.port}/composed`,
            method: 'GET',
            headers: {},
            body: ''
        }
        const held = await engine.compose({ ...request, replayOf: 'earlier', returnPaused: true })
        expect(held).toMatchObject({ state: 'pending', paused: 'request', replayOf: 'earlier' })
        // Its connection stays open, so the exchange still completes once resumed.
        engine.resume(held.id, { headerEdits: { 'x-a': '2' } })
        const t = await settled(engine, (t) => t.id === held.id)
        expect(t).toMatchObject({ status: 200, replayOf: 'earlier' })
        expect(t.error).toBeUndefined()
        expect(t.requestHeaders['x-a']).toBe('2')

        // Without the option the caller keeps waiting, as the replay panel does.
        const next = pausedAt('request')
        const waiting = engine.compose(request)
        engine.resume(await next)
        expect(await waiting).toMatchObject({ state: 'completed', status: 200 })
    })

    it('fails a request aborted at a breakpoint', async () => {
        use(rule({ id: 'bp2', kind: 'breakpoint', url: '*/abort', request: true }))
        const url = `http://127.0.0.1:${origin.port}/abort`
        const paused = new Promise<string>((resolve) => {
            const listener = (event: {
                type: string
                transaction?: { id: string; paused?: string }
            }) => {
                if (event.type === 'transaction' && event.transaction?.paused === 'request') {
                    engine.off('event', listener)
                    resolve(event.transaction.id)
                }
            }
            engine.on('event', listener)
        })
        const reply = viaProxy(engine.settings.port, url)
        const id = await paused
        engine.abort(id)
        expect((await reply).status).toBe(502)
        const t = await settled(engine, (t) => t.id === id)
        expect(t.state).toBe('error')
        expect(() => engine.resume(id)).toThrow()
    })

    it('holds every request and response while intercepting', async () => {
        use()
        engine.intercepting = true
        try {
            const url = `http://127.0.0.1:${origin.port}/intercept-all`
            const held = pausedAt('request')
            const reply = viaProxy(engine.settings.port, url, { method: 'POST' }, 'body')
            const id = await held
            expect(engine.transactions.get(id)!.requestBody).toBe('body')
            const heldResponse = pausedAt('response')
            engine.resume(id, {})
            expect(await heldResponse).toBe(id)
            engine.resume(id, { status: 201, body: '{"edited":true}' })
            const result = await reply
            expect(result.status).toBe(201)
            expect(JSON.parse(result.body)).toEqual({ edited: true })
            const t = await settled(engine, (t) => t.id === id)
            expect(t.paused).toBeUndefined()
        } finally {
            engine.intercepting = false
        }
    })

    it('applies a rule only when headers, query and body match too', async () => {
        use(
            rule({
                id: 'm',
                kind: 'block',
                url: '*/orders*',
                status: 418,
                match: {
                    headers: { 'x-env': 'staging' },
                    query: { dry: '' },
                    body: '"qty":0'
                }
            })
        )
        const send = (path: string, headers: Record<string, string>, body: string) =>
            viaProxy(
                engine.settings.port,
                `http://127.0.0.1:${origin.port}${path}`,
                { method: 'POST', headers },
                body
            )
        const staging = { 'X-Env': 'staging', 'content-type': 'application/json' }
        expect((await send('/orders?dry', staging, '{"qty":0}')).status).toBe(418)
        // Any one condition that does not hold lets the request through, body intact.
        const other = await send('/orders?dry', staging, '{"qty":5}')
        expect(other.status).toBe(200)
        expect(JSON.parse(other.body).body).toBe('{"qty":5}')
        expect((await send('/orders', staging, '{"qty":0}')).status).toBe(200)
        expect((await send('/orders?dry', { 'x-env': 'prod' }, '{"qty":0}')).status).toBe(200)
        // The body is matched as the server would read it, not as it travelled.
        const gzipped = await new Promise<number>((resolve, reject) => {
            const url = `http://127.0.0.1:${origin.port}/orders?dry=1`
            http.request(
                {
                    host: '127.0.0.1',
                    port: engine.settings.port,
                    path: url,
                    method: 'POST',
                    headers: { host: new URL(url).host, ...staging, 'content-encoding': 'gzip' }
                },
                (response) => response.resume().on('end', () => resolve(response.statusCode!))
            )
                .on('error', reject)
                .end(zlib.gzipSync('{"qty":0}'))
        })
        expect(gzipped).toBe(418)
    })

    it('leaves a request without an answer until the client gives up', async () => {
        let reached = 0
        const quiet = await httpServer((_req, res) => {
            reached++
            res.end('ok')
        })
        try {
            use(rule({ id: 'f', kind: 'fault', name: 'black hole', url: '*/stall*', fault: 'timeout' }))
            const url = `http://127.0.0.1:${quiet.port}/stall`
            const outcome = await new Promise<string>((resolve) => {
                const request = http.request(
                    { host: '127.0.0.1', port: engine.settings.port, path: url },
                    () => resolve('answered')
                )
                request.on('error', () => resolve('gave up'))
                request.end()
                setTimeout(() => request.destroy(new Error('client timeout')), 500)
            })
            expect(outcome).toBe('gave up')
            const t = await settled(engine, (t) => t.url === url)
            expect(t.state).toBe('error')
            expect(t.status).toBeUndefined()
            expect(t.rules).toEqual(['black hole'])
            // Clearing the list lets breakpoints go; a stalled request must stay unanswered.
            const cleared = await new Promise<string>((resolve) => {
                const request = http.request(
                    { host: '127.0.0.1', port: engine.settings.port, path: `${url}?again` },
                    (response) => resolve(`answered ${response.statusCode}`)
                )
                request.on('error', () => resolve('gave up'))
                request.end()
                setTimeout(() => engine.clear(), 150)
                setTimeout(() => request.destroy(new Error('client timeout')), 500)
            })
            expect(cleared).toBe('gave up')
            expect(reached).toBe(0)
        } finally {
            quiet.server.close()
        }
    })

    it('drops the connection without an answer', async () => {
        let reached = 0
        const quiet = await httpServer((_req, res) => {
            reached++
            res.end('ok')
        })
        try {
            use(rule({ id: 'c', kind: 'fault', name: 'cut', url: '*/cut*', fault: 'close' }))
            const url = `http://127.0.0.1:${quiet.port}/cut`
            // Neither a 502 nor any other answer: the client only sees the connection end.
            await expect(viaProxy(engine.settings.port, url)).rejects.toThrow()
            const t = await settled(engine, (t) => t.url === url)
            expect(t.state).toBe('error')
            expect(t.error).toContain('cut')
            expect(t.status).toBeUndefined()
            expect(t.rules).toEqual(['cut'])
            expect(reached).toBe(0)
            // Other requests are not affected.
            const ok = await viaProxy(engine.settings.port, `http://127.0.0.1:${quiet.port}/fine`)
            expect(ok.body).toBe('ok')
        } finally {
            quiet.server.close()
        }
    })

    it('ignores disabled rules', async () => {
        use(rule({ id: 'off', kind: 'block', url: '*', enabled: false }))
        const reply = await viaProxy(engine.settings.port, `http://127.0.0.1:${origin.port}/on`)
        expect(reply.status).toBe(200)
    })
})
