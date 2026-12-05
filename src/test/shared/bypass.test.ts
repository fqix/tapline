import { expect, it } from 'vitest'
import { bypassVariants } from '../../shared/bypass'
import type { ComposeRequest } from '../../shared/model'

const request: ComposeRequest = {
    url: 'https://example.test/admin/users?page=1',
    method: 'GET',
    headers: { Accept: 'text/html' },
    body: ''
}

it('generates gobypass403-style path, method and header variants', () => {
    const variants = bypassVariants(request)
    const labels = variants.map((v) => v.label)
    expect(labels).toContain('suffix:/..;/')
    expect(labels).toContain('prefix:/%2f/')
    expect(labels).toContain('mid:%2f')
    expect(labels).toContain('method:POST')
    expect(labels).toContain('header:X-Original-URL')
    expect(labels).toContain('root:X-Original-URL')
    expect(labels).toContain('ip:X-Forwarded-For')
    expect(variants.length).toBeGreaterThan(50)
    for (const variant of variants) {
        expect(() => new URL(variant.request.url)).not.toThrow()
        expect(new URL(variant.request.url).search).toBe('?page=1')
    }
})

it('keeps the working URL in header bypasses and deduplicates requests', () => {
    const variants = bypassVariants(request)
    const header = variants.find((v) => v.label === 'header:X-Original-URL')
    expect(header?.request.url).toBe(request.url)
    expect(header?.request.headers['X-Original-URL']).toBe('/admin/users?page=1')
    const root = variants.find((v) => v.label === 'root:X-Original-URL')
    expect(new URL(root!.request.url).pathname).toBe('/')
    expect(root?.request.headers['X-Original-URL']).toBe('/admin/users?page=1')

    const keys = variants.map(
        (v) => `${v.request.method} ${v.request.url} ${JSON.stringify(v.request.headers)}`
    )
    expect(new Set(keys).size).toBe(keys.length)
})
