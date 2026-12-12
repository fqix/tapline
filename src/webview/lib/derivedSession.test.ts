import { describe, expect, it } from 'vitest'
import type { Transaction } from '../../shared/model'
import { sessionFromTransaction } from './derivedSession'

const request = (extra: Partial<Transaction> = {}): Transaction =>
    ({
        id: 't1',
        timestamp: 42,
        method: 'POST',
        url: 'https://api.example.com/login?next=/home&access_token=query-token',
        host: 'api.example.com',
        path: '/login?next=/home&access_token=query-token',
        requestHeaders: {
            Authorization: 'Bearer abc',
            Cookie: 'sid=1; theme=dark',
            'X-Api-Key': 'key-1',
            'Content-Type': 'application/json',
            'User-Agent': 'test'
        },
        ...extra
    }) as Transaction

describe('sessionFromTransaction', () => {
    it('extracts auth headers, cookies and token query params only', () => {
        const session = sessionFromTransaction(request())
        expect(session.name).toBe('api.example.com/login')
        expect(session.requestOriginalId).toBe('t1')
        expect(session.timestamp).toBe(42)
        expect(session.method).toBe('POST')
        expect(session.host).toBe('api.example.com')
        expect(session.hostPatterns).toEqual(['api.example.com'])
        expect(session.credentials).toEqual({
            headers: { Authorization: 'Bearer abc', 'X-Api-Key': 'key-1' },
            cookies: { sid: '1', theme: 'dark' },
            queryParams: { access_token: 'query-token' }
        })
        // Applied headers carry the Cookie too, so existing session merging reuses it.
        expect(session.headers).toEqual({
            Authorization: 'Bearer abc',
            'X-Api-Key': 'key-1',
            Cookie: 'sid=1; theme=dark'
        })
    })

    it('still derives a named session when the request has no credentials', () => {
        const session = sessionFromTransaction(
            request({
                url: 'https://example.com/health',
                host: 'example.com',
                path: '/health',
                requestHeaders: {}
            })
        )
        expect(session.name).toBe('example.com/health')
        expect(session.credentials).toEqual({ headers: {}, cookies: {}, queryParams: {} })
        expect(session.headers).toEqual({})
    })
})
