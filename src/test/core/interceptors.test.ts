import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import http2 from 'node:http2'
import tls from 'node:tls'
import { Engine } from '../../core/engine'
import {
    InterceptorChain,
    requestInterceptorFromDescriptor,
    responseInterceptorFromDescriptor,
    type RequestInput,
    type ResponseInput
} from '../../core/interceptors'
import {
    CORE,
    httpServer,
    httpsServer,
    selfSigned,
    settled,
    startEngine,
    viaProxy,
    viaProxyTLS
} from '../helpers/helpers'

const client = { remoteAddress: '127.0.0.1', remotePort: 1234 }
const log = () => {}

const requestInput = (over: Partial<RequestInput> = {}): RequestInput => ({
    id: '1',
    method: 'GET',
    url: 'http://127.0.0.1/api',
    headers: { host: '127.0.0.1' },
    client,
    body: Buffer.from('hello'),
    read: async () => Buffer.from('hello'),
    ...over
})

const responseInput = (over: Partial<ResponseInput> = {}): ResponseInput => ({
    id: '1',
    status: 200,
    headers: { 'content-type': 'text/plain' },
    body: Buffer.from('upstream'),
    read: async () => Buffer.from('upstream'),
    request: { method: 'GET', url: 'http://127.0.0.1/api', headers: { host: '127.0.0.1' } },
    ...over
})

describe('InterceptorChain', () => {
    it('runs request interceptors in registration order and response interceptors in reverse', async () => {
        const chain = new InterceptorChain()
        const seen: string[] = []
        chain.addRequestInterceptor({
            id: 'r1',
            onRequest: async (req) => {
                seen.push('r1')
                return { headers: { 'x-one': '1' } }
            }
        })
        chain.addRequestInterceptor({
            id: 'r2',
            onRequest: (req) => {
                seen.push('r2')
                expect(req.headers['x-one']).toBe('1')
            }
        })
        chain.addResponseInterceptor({
            id: 's1',
            onResponse: () => {
                seen.push('s1')
            }
        })
        chain.addResponseInterceptor({
            id: 's2',
            onResponse: () => {
                seen.push('s2')
            }
        })
        const request = await chain.runRequest(requestInput(), log)
        expect(request?.kind).toBe('modified')
        if (request?.kind === 'modified') expect(request.headers['x-one']).toBe('1')
        await chain.runResponse(responseInput(), log)
        expect(seen).toEqual(['r1', 'r2', 's2', 's1'])
    })

    it('short-circuits with a synthetic response and fails readable errors', async () => {
        const chain = new InterceptorChain()
        chain.addRequestInterceptor({
            id: 'mock',
            onRequest: () => ({ respond: { status: 201, body: 'synthetic' } })
        })
        const responded = await chain.runRequest(requestInput(), log)
        expect(responded?.kind).toBe('respond')
        if (responded?.kind === 'respond') {
            expect(responded.response.status).toBe(201)
            expect(responded.response.body.toString()).toBe('synthetic')
        }
        chain.clear()
        chain.addRequestInterceptor({
            id: 'boom',
            onRequest: () => {
                throw new Error('nope')
            }
        })
        expect(await chain.runRequest(requestInput(), log)).toEqual({
            kind: 'error',
            message: 'nope',
            interceptor: 'boom'
        })
        chain.clear()
        chain.addResponseInterceptor({
            id: 'drop',
            onResponse: async () => ({ error: 'gone', disconnect: true })
        })
        expect(await chain.runResponse(responseInput(), log)).toMatchObject({
            kind: 'error',
            message: 'gone',
            disconnect: true,
            interceptor: 'drop'
        })
    })

    it('honours scope and enabled, and converts wire descriptors', async () => {
        const chain = new InterceptorChain()
        chain.addRequestInterceptor(requestInterceptorFromDescriptor({ id: 'off', enabled: false, headers: { 'x-off': '1' } }))
        chain.addRequestInterceptor(
            requestInterceptorFromDescriptor({
                id: 'scoped',
                scope: { url: '*/other*', method: 'POST' },
                headers: { 'x-scoped': '1' }
            })
        )
        chain.addRequestInterceptor(
            requestInterceptorFromDescriptor({
                id: 'global',
                name: 'tagger',
                headers: { 'x-tag': 'yes' },
                body: 'changed'
            })
        )
        const outcome = await chain.runRequest(requestInput(), log)
        expect(outcome?.kind).toBe('modified')
        if (outcome?.kind === 'modified') {
            expect(outcome.headers['x-tag']).toBe('yes')
            expect(outcome.headers['x-scoped']).toBeUndefined()
            expect(outcome.body?.toString()).toBe('changed')
        }
        expect(chain.listRequestDescriptors()).toContainEqual(
            expect.objectContaining({ id: 'global', name: 'tagger', enabled: true })
        )
        chain.addResponseInterceptor(
            responseInterceptorFromDescriptor({ id: 'rewrite', status: 418, headers: { 'x-teapot': '1' } })
        )
        const response = await chain.runResponse(responseInput(), log)
        expect(response).toMatchObject({ kind: 'modified', status: 418 })
        if (response?.kind === 'modified') expect(response.headers['x-teapot']).toBe('1')
        chain.active = false
        expect(await chain.runRequest(requestInput(), log)).toBeUndefined()
        expect(await chain.runResponse(responseInput(), log)).toBeUndefined()
    })

    it('registration reactivates a stopped chain', async () => {
        const chain = new InterceptorChain()
        chain.active = false
        chain.addRequestInterceptor({
            id: 'late',
            onRequest: () => ({ headers: { 'x-late': '1' } })
        })
        expect(chain.active).toBe(true)
        expect(await chain.runRequest(requestInput(), log)).toMatchObject({ kind: 'modified' })
        chain.active = false
        chain.addResponseInterceptor({ id: 'late-response', onResponse: () => {} })
        expect(chain.active).toBe(true)
    })
})

const describeCore = existsSync(CORE) ? describe : describe.skip

describeCore('interceptors with the bundled core', () => {
    let engine: Engine
    let origin: Awaited<ReturnType<typeof httpServer>>
    let hits = 0

    beforeAll(async () => {
        origin = await httpServer((req, res) => {
            hits++
            const chunks: Buffer[] = []
            req.on('data', (c) => chunks.push(c))
            req.on('end', () => {
                res.writeHead(200, { 'content-type': 'application/json', 'x-server': 'origin' })
                res.end(
                    JSON.stringify({
                        method: req.method,
                        url: req.url,
                        body: Buffer.concat(chunks).toString(),
                        headers: req.headers
                    })
                )
            })
        })
        engine = await startEngine()
    }, 60000)

    afterAll(async () => {
        await engine?.stop()
        origin?.server.close()
    })

    const reset = () => {
        engine.interceptors.clear()
        engine.interceptorsActive = true
        engine.intercepting = false
        engine.settings.rules = []
        engine.settings.sslNoHosts = []
        hits = 0
    }

    it('modifies the request before it reaches upstream and the response on the way back', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/echo`
        engine.addRequestInterceptor({
            id: 'tag',
            scope: { url: '*/echo' },
            onRequest: async (req) => {
                expect((await req.body()).toString()).toBe('ping')
                return { headers: { 'x-tag': 'yes' }, body: 'pong' }
            }
        })
        engine.addResponseInterceptor({
            id: 'status',
            onResponse: (res) => ({ status: 202, headers: { 'x-rewritten': '1' } })
        })
        const reply = await viaProxy(engine.settings.port, url, { method: 'POST' }, 'ping')
        expect(reply.status).toBe(202)
        const seen = JSON.parse(reply.body)
        expect(seen.headers['x-tag']).toBe('yes')
        expect(seen.body).toBe('pong')
        const t = await settled(engine, (t) => t.url === url)
        // interceptedBy names the last interceptor to act, which is the response one.
        expect(t.interceptedBy).toBe('status')
    })

    it('acceptance: global respond interceptor, no scope, chain active', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/anything`
        engine.addRequestInterceptor(
            requestInterceptorFromDescriptor({
                id: 'acceptance',
                respond: { status: 200, body: 'synthetic' }
            })
        )
        engine.interceptorsActive = true
        const reply = await viaProxy(engine.settings.port, url)
        expect(reply.status).toBe(200)
        expect(reply.body).toBe('synthetic')
        expect(hits).toBe(0)
        const t = await settled(engine, (t) => t.url === url)
        expect(t.interceptedBy).toBe('acceptance')
    })

    it('short-circuits without contacting upstream', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/mock`
        engine.addRequestInterceptor(
            requestInterceptorFromDescriptor({
                id: 'mock',
                scope: { url: '*/mock' },
                respond: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'synthetic' }
            })
        )
        const reply = await viaProxy(engine.settings.port, url)
        expect(reply.status).toBe(200)
        expect(reply.body).toBe('synthetic')
        expect(hits).toBe(0)
        const t = await settled(engine, (t) => t.url === url)
        expect(t.local).toBe(true)
        expect(t.interceptedBy).toBe('mock')
        expect(t.interceptorError).toBeUndefined()
    })

    it('answers a readable 502 and records the failure when an interceptor throws', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/boom`
        engine.addRequestInterceptor({
            id: 'boom',
            onRequest: () => {
                throw new Error('kaboom')
            }
        })
        const reply = await viaProxy(engine.settings.port, url)
        expect(reply.status).toBe(502)
        expect(reply.body).toContain('kaboom')
        expect(hits).toBe(0)
        const t = await settled(engine, (t) => t.url === url)
        expect(t.interceptorError).toContain('kaboom')
        expect(engine.logs.some((l) => l.level === 'error' && l.message.includes('kaboom'))).toBe(true)
    })

    it('fails the response with an interceptor error', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/bad-response`
        engine.addResponseInterceptor(
            responseInterceptorFromDescriptor({ id: 'bad', scope: { url: '*/bad-response' }, error: 'broken upstream' })
        )
        const reply = await viaProxy(engine.settings.port, url)
        expect(reply.status).toBe(502)
        expect(reply.body).toContain('broken upstream')
        const t = await settled(engine, (t) => t.url === url)
        expect(t.interceptorError).toContain('broken upstream')
    })

    it('passes through untouched while inactive or for excluded hosts', async () => {
        reset()
        const url = `http://127.0.0.1:${origin.port}/plain`
        engine.addRequestInterceptor({
            id: 'never',
            onRequest: () => ({ respond: { status: 299, body: 'nope' } })
        })
        engine.interceptorsActive = false
        expect((await viaProxy(engine.settings.port, url)).status).toBe(200)
        engine.interceptorsActive = true
        engine.settings.sslNoHosts = ['127.0.0.1']
        expect((await viaProxy(engine.settings.port, url)).status).toBe(200)
        expect(hits).toBe(2)
    })

    it('removes interceptors by id', async () => {
        reset()
        engine.addRequestInterceptor({ id: 'temp', onRequest: () => ({ error: 'temp' }) })
        expect(engine.removeRequestInterceptor('temp')).toBe(true)
        expect(engine.removeRequestInterceptor('temp')).toBe(false)
        expect(engine.interceptors.requestCount).toBe(0)
        const reply = await viaProxy(engine.settings.port, `http://127.0.0.1:${origin.port}/after-remove`)
        expect(reply.status).toBe(200)
    })

    it('intercepts decrypted HTTPS traffic from a browser-like client', async () => {
        reset()
        const secure = await httpsServer(selfSigned(), (req, res) => {
            hits++
            res.writeHead(200, { 'content-type': 'text/plain', 'x-server': 'secure' })
            res.end(`tag=${req.headers['x-tag'] ?? 'none'} ${req.url}`)
        })
        try {
            const root = readFileSync(engine.certificatePath, 'utf8')
            engine.settings.insecureUpstream = true
            const url = `https://127.0.0.1:${secure.port}/page`
            engine.addRequestInterceptor({
                id: 'tag',
                onRequest: () => ({ headers: { 'x-tag': 'browser' } })
            })
            engine.addResponseInterceptor({
                id: 'rewrite',
                onResponse: async (res) => ({
                    headers: { 'x-intercepted': '1' },
                    body: `intercepted: ${(await res.body()).toString()}`
                })
            })
            const reply = await viaProxyTLS(engine.settings.port, url, root)
            expect(reply.status).toBe(200)
            expect(reply.body).toBe('intercepted: tag=browser /page')
            expect(hits).toBe(1)
            const t = await settled(engine, (t) => t.url === url)
            expect(t.tls).toBe(true)
            expect(t.interceptedBy).toBe('rewrite')
        } finally {
            secure.server.close()
        }
    })

    it('intercepts HTTP/2 streams over a reused browser connection', async () => {
        reset()
        const secure = await httpsServer(selfSigned(), (req, res) => {
            hits++
            res.writeHead(200, { 'content-type': 'text/plain' })
            res.end(`tag=${req.headers['x-tag'] ?? 'none'} ${req.url}`)
        })
        engine.settings.insecureUpstream = true
        const socket = await new Promise<import('node:net').Socket>((resolve, reject) => {
            const req = http.request({
                host: '127.0.0.1',
                port: engine.settings.port,
                method: 'CONNECT',
                path: `localhost:${secure.port}`
            })
            req.once('connect', (_res, socket) => resolve(socket))
            req.once('error', reject)
            req.end()
        })
        const client = http2.connect(`https://localhost:${secure.port}`, {
            createConnection: () =>
                tls.connect({
                    socket,
                    servername: 'localhost',
                    ALPNProtocols: ['h2'],
                    ca: readFileSync(engine.certificatePath)
                })
        })
        try {
            engine.addRequestInterceptor({
                id: 'tag',
                onRequest: () => ({ headers: { 'x-tag': 'h2' } })
            })
            engine.addRequestInterceptor({
                id: 'mock',
                scope: { url: '*/mocked' },
                onRequest: () => ({ respond: { status: 200, body: 'synthetic-h2' } })
            })
            const exchange = (path: string) =>
                new Promise<string>((resolve, reject) => {
                    const req = client.request({ ':path': path })
                    const chunks: Buffer[] = []
                    req.once('error', reject)
                    req.on('data', (chunk) => chunks.push(chunk))
                    req.once('end', () => resolve(Buffer.concat(chunks).toString()))
                    req.end()
                })
            expect(await exchange('/page')).toBe('tag=h2 /page')
            expect(await exchange('/mocked')).toBe('synthetic-h2')
            expect(hits).toBe(1)
        } finally {
            client.destroy()
            socket.destroy()
            secure.server.close()
        }
    })
})
