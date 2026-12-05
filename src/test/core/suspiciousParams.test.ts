import { expect, it } from 'vitest'
import type { Transaction } from '../../shared/model'
import {
    paramCategories,
    paramCategoryLabel,
    suspiciousCategories
} from '../../shared/suspiciousParams'
import { matches, parseQuery } from '../../webview/lib/filter'
import { defaultFilters } from '../../webview/lib/filter'
import { toRow, type Row } from '../../webview/types/messages'

it('groups English and localized parameter names by category', () => {
    expect(paramCategories('dest')).toContain('ssrf')
    expect(paramCategories('redirect_uri')).toContain('redirect')
    expect(paramCategories('archivo')).toEqual(expect.arrayContaining(['ssrf', 'sqli', 'lfi']))
    expect(paramCategoryLabel('cmd')).toContain('RCE')
    expect(paramCategories('password[$ne]')).toEqual(expect.arrayContaining(['nosqli']))
    expect(paramCategories('constructor[prototype][isAdmin]')).toEqual(
        expect.arrayContaining(['prototype', 'access'])
    )
    expect(paramCategories('plantilla')).toContain('ssti')
    expect(paramCategories('subir')).toContain('upload')
    expect(paramCategories('sesion')).toContain('auth')
    expect(paramCategories('cuenta')).toContain('access')
    const localized: Record<string, string> = {
        mudi: 'ssrf',
        bericht: 'sqli',
        kewado: 'xss',
        daunroudo: 'lfi',
        xiayiye: 'redirect',
        mingling: 'rce',
        zhanghao: 'access',
        muban: 'ssti',
        hochladen: 'upload',
        lingpai: 'auth',
        datos_xml: 'xxe'
    }
    for (const [name, category] of Object.entries(localized))
        expect(paramCategories(name)).toContain(category)
    expect(paramCategories('harmless')).toEqual([])
})

it('reads nested JSON, multipart and JSON-style body keys', () => {
    const request = {
        url: 'https://example.test/api',
        requestHeaders: { 'Content-Type': 'application/json' },
        requestBody: '{"username":{"$ne":""},"__proto__":{"isAdmin":true},"role":"admin"}',
        requestBinary: false
    } as unknown as Transaction
    expect(suspiciousCategories(request)).toEqual(
        expect.arrayContaining(['NoSQLi', 'PrototypePollution', 'AccessControl'])
    )
    const multipart = {
        url: 'https://example.test/upload',
        requestHeaders: { 'Content-Type': 'multipart/form-data; boundary=x' },
        requestBody:
            '--x\r\nContent-Disposition: form-data; name="cmd"\r\n\r\nid\r\n--x--',
        requestBinary: false
    } as unknown as Transaction
    expect(suspiciousCategories(multipart)).toContain('RCE')
})

it('filters the newer parameter categories', () => {
    const row = toRow({
        url: 'https://example.test/api',
        requestHeaders: { 'Content-Type': 'application/json' },
        requestBody: '{"$where":"this.username==\'admin\'"}',
        requestBinary: false,
        id: '1',
        scheme: 'https',
        responseHeaders: {},
        frames: []
    } as unknown as Transaction) as Row
    expect(matches(row, defaultFilters, parseQuery('param:nosql'))).toBe(true)
    expect(matches(row, defaultFilters, parseQuery('param:xxe'))).toBe(false)
    const localized = toRow({
        url: 'https://example.test/api',
        requestHeaders: { 'Content-Type': 'application/json' },
        requestBody: '{"plantilla":"x","subir":"1","sesion":"1"}',
        requestBinary: false,
        id: '2',
        scheme: 'https',
        responseHeaders: {},
        frames: []
    } as unknown as Transaction) as Row
    for (const filter of ['param:ssti', 'param:upload', 'param:auth']) {
        expect(matches(localized, defaultFilters, parseQuery(filter))).toBe(true)
    }
})

it('highlights matching query and form parameters of a request', () => {
    const request = {
        url: 'https://example.test/search?archivo=x&q=1',
        requestHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
        requestBody: 'cmd=id',
        requestBinary: false
    } as unknown as Transaction
    expect(suspiciousCategories(request)).toEqual(
        expect.arrayContaining(['SSRF', 'SQLi', 'XSS', 'LFI', 'OpenRedirect', 'RCE'])
    )
    const row = toRow({
        ...request,
        id: '1',
        scheme: 'https',
        responseHeaders: {},
        frames: []
    }) as Row
    expect(row.paramHits).toContain('RCE')
    expect(matches(row, defaultFilters, parseQuery('param:rce'))).toBe(true)
    expect(matches(row, defaultFilters, parseQuery('param:xss'))).toBe(true)
    expect(matches(row, defaultFilters, parseQuery('-param:ssrf'))).toBe(false)
})
