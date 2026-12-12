import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
    enabled: true,
    server: ''
}))

vi.mock('../../extension/preferences', () => ({
    preferences: {
        get: (key: string, fallback: unknown) => {
            if (key === 'oob.enabled') return state.enabled
            if (key === 'oob.server') return state.server
            return fallback
        },
        onDidChange: () => ({ dispose() {} })
    }
}))

const { Oob, findInteractshClient, parseInteractshUrl } = await import('../../extension/oob')

function fakeProcess() {
    const proc = new EventEmitter() as EventEmitter & {
        stdout: PassThrough
        stderr: PassThrough
        kill: ReturnType<typeof vi.fn>
    }
    proc.stdout = new PassThrough()
    proc.stderr = new PassThrough()
    proc.kill = vi.fn(() => {
        proc.emit('exit', 0, 'SIGTERM')
        return true
    })
    return proc
}

beforeEach(() => {
    state.enabled = true
    state.server = ''
})

describe('parseInteractshUrl', () => {
    it('extracts interactsh payload hostnames and ignores banners', () => {
        expect(parseInteractshUrl('\x1b[34m[INF]\x1b[0m projectdiscovery.io')).toBeUndefined()
        expect(parseInteractshUrl('[INF] interactsh.com')).toBeUndefined()
        expect(parseInteractshUrl('{"protocol":"http"}')).toBeUndefined()
        expect(
            parseInteractshUrl('\x1b[34m[INF]\x1b[0m c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.pro')
        ).toBe('c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.pro')
        expect(parseInteractshUrl('[INF] custom.oob.local', true)).toBe('custom.oob.local')
    })
})

describe('findInteractshClient', () => {
    it('prefers PATH and falls back to Go / pdtm bin directories', () => {
        expect(
            findInteractshClient(
                'linux',
                { PATH: '/usr/bin:/custom/bin' },
                '/home/u',
                (p) => p === '/home/u/.pdtm/go/bin/interactsh-client'
            )
        ).toBe('/home/u/.pdtm/go/bin/interactsh-client')
        expect(
            findInteractshClient(
                'linux',
                { PATH: '/usr/bin:/custom/bin' },
                '/home/u',
                (p) => p === '/custom/bin/interactsh-client'
            )
        ).toBe('/custom/bin/interactsh-client')
    })
})

describe('Oob process runner', () => {
    it('spawns interactsh-client, exposes its URL, records interactions and kills it on stop', async () => {
        const proc = fakeProcess()
        const spawnMock = vi.fn(() => proc as unknown as ChildProcess)
        state.server = 'https://oast.example'
        const oob = new Oob(spawnMock, () => '/usr/local/bin/interactsh-client')

        const startPromise = oob.start()
        expect(spawnMock).toHaveBeenCalledWith(
            '/usr/local/bin/interactsh-client',
            ['-json', '-server', 'https://oast.example'],
            expect.objectContaining({ stdio: ['ignore', 'pipe', 'pipe'] })
        )

        proc.stderr.write('[INF] Listing 1 payload for OOB Testing\n')
        proc.stderr.write('[INF] c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.example\n')
        await startPromise

        expect(oob.state.running).toBe(true)
        expect(oob.url).toBe('c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.example')

        proc.stdout.write(
            JSON.stringify({
                protocol: 'http',
                'full-id': 'c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.example',
                'raw-request': 'GET /ping HTTP/1.1',
                timestamp: '2026-12-12T17:00:00Z'
            }) + '\n'
        )
        await vi.waitFor(() => expect(oob.interactions).toHaveLength(1))
        expect(oob.interactions[0]).toMatchObject({
            protocol: 'http',
            endpointId: 'c23b2la0kl1kr8f03000a1b2c3d4e5f6g.oast.example',
            raw: 'GET /ping HTTP/1.1'
        })

        oob.stop()
        expect(proc.kill).toHaveBeenCalledWith('SIGTERM')
        expect(oob.state.running).toBe(false)
        expect(oob.url).toBeUndefined()
    })

    it('rejects when disabled or when interactsh-client is missing', async () => {
        state.enabled = false
        const disabled = new Oob(vi.fn(), () => 'interactsh-client')
        await expect(disabled.start()).rejects.toThrow('Enable OOB in Settings first')

        state.enabled = true
        const proc = fakeProcess()
        const missing = new Oob(
            () => proc as unknown as ChildProcess,
            () => 'interactsh-client'
        )
        const pending = missing.start()
        proc.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
        await expect(pending).rejects.toThrow('interactsh-client not found')
    })
})
