import { describe, it, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { Engine } from '../../core/engine'
import { SharedCore } from '../../agent/sharedCore'
import {
    httpServer,
    httpsServer,
    viaProxy,
    viaProxyTLS,
    selfSigned,
    settled,
    CORE
} from '../helpers/helpers'
import { toRow } from '../../webview/types/messages'
import { aggregate } from '../../webview/lib/stats'

const describeCore = existsSync(CORE) ? describe : describe.skip

/** The production path: a session engine on the shared core. Captured transactions carry
 *  duration/requestBytes/responseBytes, and the webview aggregate must turn them into
 *  non-zero statistics (previously reported as always 0). */
function productionEngine() {
    const directory = mkdtempSync(join(tmpdir(), 'tapline-stats-'))
    const core = new SharedCore(directory, CORE)
    const engine = new Engine(directory, CORE, core)
    engine.settings.port = 0
    core.register(
        engine,
        'tapline-' + createHash('sha256').update('stats').digest('hex').slice(0, 32)
    )
    return engine
}

function statsFor(engine: Engine, url: string) {
    return settled(engine, (t) => t.url === url && t.state !== 'pending').then((t) =>
        aggregate([toRow(t)])
    )
}

describeCore('statistics', () => {
    it('aggregates HTTP traffic into non-zero requests, bytes and duration', async () => {
        const engine = productionEngine()
        await engine.start()
        const { server, port } = await httpServer((req, res) => {
            let body = ''
            req.on('data', (c) => (body += c))
            req.on('end', () => {
                res.writeHead(200, { 'content-type': 'text/plain' })
                res.end('ok-' + body.length)
            })
        })
        try {
            // POST with a body so every statistic (sent/received/totalTime) is exercised.
            await viaProxy(
                engine.settings.port,
                `http://127.0.0.1:${port}/echo`,
                { method: 'POST', headers: { 'content-type': 'text/plain' } },
                'hello request body'
            )
            const s = await statsFor(engine, `http://127.0.0.1:${port}/echo`)
            expect(s.requests).toBe(1)
            expect(s.received).toBeGreaterThan(0)
            expect(s.sent).toBeGreaterThan(0)
            expect(s.totalTime).toBeGreaterThan(0)
        } finally {
            server.close()
            await engine.stop()
        }
    })

    it('aggregates a bodiless GET into non-zero requests, received bytes and duration', async () => {
        const engine = productionEngine()
        await engine.start()
        const { server, port } = await httpServer((_req, res) => {
            res.writeHead(200, { 'content-type': 'text/plain' })
            res.end('hello world this is a test body')
        })
        try {
            await viaProxy(engine.settings.port, `http://127.0.0.1:${port}/get`)
            const s = await statsFor(engine, `http://127.0.0.1:${port}/get`)
            expect(s.requests).toBe(1)
            // requestBytes is the request body, which a GET does not have, so `sent`
            // is legitimately 0 here; the rest of the statistics must still be non-zero.
            expect(s.received).toBeGreaterThan(0)
            expect(s.totalTime).toBeGreaterThan(0)
        } finally {
            server.close()
            await engine.stop()
        }
    })

    it('aggregates HTTPS traffic into non-zero requests, bytes and duration', async () => {
        const engine = productionEngine()
        // The throwaway upstream server uses a self-signed cert; don't let upstream
        // verification mask the capture under test (the CA trust is for the client).
        engine.settings.sslHosts = ['localhost', '127.0.0.1']
        engine.settings.insecureUpstream = true
        await engine.start()
        const identity = selfSigned()
        const { server, port } = await httpsServer(identity, (_req, res) => {
            res.writeHead(200, { 'content-type': 'text/plain' })
            res.end('hello https body')
        })
        try {
            const ca = await readFile(engine.caBundlePath, 'utf8')
            await viaProxyTLS(
                engine.settings.port,
                `https://localhost:${port}/echo`,
                ca,
                { method: 'POST', headers: { 'content-type': 'text/plain' } },
                'hello https body'
            )
            const s = await statsFor(engine, `https://localhost:${port}/echo`)
            expect(s.requests).toBe(1)
            expect(s.received).toBeGreaterThan(0)
            expect(s.sent).toBeGreaterThan(0)
            expect(s.totalTime).toBeGreaterThan(0)
        } finally {
            server.close()
            await engine.stop()
        }
    })
})
