import { describe, expect, it, vi } from 'vitest'
import { Engine } from '../../core/engine'
import { toRow } from '../../webview/types/messages'

async function setup() {
    const engine = new Engine('/unused', '/unused')
    await engine.request('a', {
        method: 'GET',
        url: 'http://localhost/test',
        headers: {},
        client: { remoteAddress: '127.0.0.1', remotePort: 1 },
        body: async () => Buffer.alloc(0)
    })
    return engine
}

describe('session annotations', () => {
    it('publishes note changes and preserves them through completion', async () => {
        const engine = await setup()
        const listener = vi.fn()
        engine.on('event', listener)
        engine.annotate('a', { note: '关键请求 <script>' })
        engine.annotate('a', { note: '更新备注' })
        await engine.response('a', {
            status: 200,
            statusMessage: 'OK',
            headers: {},
            body: async () => Buffer.alloc(0)
        })
        engine.responseData('a', Buffer.from('hello'))
        engine.responseEnd('a', {})
        const t = engine.transactions.get('a')!
        expect(toRow(t)).toMatchObject({ note: '更新备注' })
        expect(listener).toHaveBeenCalledWith({ type: 'transaction', transaction: t })
        engine.annotate('a', { note: '' })
        expect(t.note).toBeUndefined()
        engine.annotate('a', { color: 'green' })
        expect(toRow(t).color).toBe('green')
        engine.annotate('a', { color: null })
        expect(t.color).toBeUndefined()
    })
    it('rejects invalid and missing records without partially changing annotations', async () => {
        const engine = await setup()
        expect(() => engine.annotate('a', { note: 'x'.repeat(2001) })).toThrow()
        expect(() => engine.annotate('a', { color: 'pink' as never })).toThrow()
        expect(engine.transactions.get('a')?.color).toBeUndefined()
        engine.clear()
        expect(() => engine.annotate('a', { note: 'lost' })).toThrow('no longer available')
    })
})
