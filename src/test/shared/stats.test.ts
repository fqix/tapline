import { describe, expect, it } from 'vitest'
import { aggregateStats, scopeMatcher, type StatsScope } from '../../shared/stats'
import type { Transaction } from '../../shared/model'

const tx = (overrides: Partial<Transaction> = {}): Transaction => ({
    id: 't1',
    sequence: 1,
    timestamp: 0,
    method: 'GET',
    url: 'https://api.example.com/',
    host: 'api.example.com',
    path: '/',
    scheme: 'https',
    client: '127.0.0.1:1',
    state: 'completed',
    status: 200,
    requestHeaders: {},
    responseHeaders: {},
    requestBody: '',
    responseBody: '',
    requestBinary: false,
    responseBinary: false,
    requestBytes: 100,
    responseBytes: 200,
    truncated: false,
    duration: 50,
    tls: true,
    frames: [],
    ...overrides
})

describe('aggregateStats', () => {
    it('aggregates All traffic: requests, inflight, errors, bytes, status buckets', () => {
        const transactions = [
            tx({ id: 't1', status: 200, duration: 50, requestBytes: 100, responseBytes: 200 }),
            tx({ id: 't2', status: 201, duration: 80, requestBytes: 50, responseBytes: 300 }),
            tx({
                id: 't3',
                status: 404,
                state: 'error',
                duration: 10,
                requestBytes: 20,
                responseBytes: 5
            }),
            tx({ id: 't4', status: 500, duration: 0, requestBytes: 0, responseBytes: 0 }),
            tx({
                id: 't5',
                state: 'pending',
                status: undefined,
                duration: 0,
                requestBytes: 0,
                responseBytes: 0
            }),
            tx({
                id: 't6',
                host: 'other.example.com',
                status: 301,
                duration: 40,
                requestBytes: 7,
                responseBytes: 8
            })
        ]
        const snapshot = aggregateStats({ kind: 'all' }, transactions, () => true, true, 1000)
        expect(snapshot.requests).toBe(6)
        expect(snapshot.inflight).toBe(1)
        expect(snapshot.errors).toBe(2) // 404 + 500
        expect(snapshot.sent).toBe(177)
        expect(snapshot.received).toBe(513)
        expect(snapshot.status).toEqual({ '2xx': 2, '3xx': 1, '4xx': 1, '5xx': 1 })
        expect(snapshot.duration).toBe(1000)
        expect(snapshot.running).toBe(true)
    })

    it('scopes to a single host', () => {
        const transactions = [
            tx({ id: 't1', host: 'api.example.com', status: 200 }),
            tx({ id: 't2', host: 'api.example.com', status: 500 }),
            tx({ id: 't3', host: 'other.example.com', status: 200 })
        ]
        const snapshot = aggregateStats(
            { kind: 'host', host: 'api.example.com' },
            transactions,
            scopeMatcher({ kind: 'host', host: 'api.example.com' }),
            false,
            0
        )
        expect(snapshot.requests).toBe(2)
        expect(snapshot.errors).toBe(1)
        expect(snapshot.status).toEqual({ '2xx': 1, '3xx': 0, '4xx': 0, '5xx': 1 })
        expect(snapshot.hosts).toEqual([{ host: 'api.example.com', requests: 2 }])
    })

    it('returns top 3 hosts by count', () => {
        const transactions = [
            tx({ id: 't1', host: 'a.example.com', status: 200 }),
            tx({ id: 't2', host: 'a.example.com', status: 200 }),
            tx({ id: 't3', host: 'a.example.com', status: 200 }),
            tx({ id: 't4', host: 'b.example.com', status: 200 }),
            tx({ id: 't5', host: 'b.example.com', status: 200 }),
            tx({ id: 't6', host: 'c.example.com', status: 200 }),
            tx({ id: 't7', host: 'd.example.com', status: 200 })
        ]
        const snapshot = aggregateStats({ kind: 'all' }, transactions, () => true, false, 0)
        expect(snapshot.hosts).toEqual([
            { host: 'a.example.com', requests: 3 },
            { host: 'b.example.com', requests: 2 },
            { host: 'c.example.com', requests: 1 }
        ])
    })

    it('empty traffic yields zeroed snapshot', () => {
        const snapshot = aggregateStats({ kind: 'all' }, [], () => true, false, 0)
        expect(snapshot.requests).toBe(0)
        expect(snapshot.inflight).toBe(0)
        expect(snapshot.errors).toBe(0)
        expect(snapshot.sent).toBe(0)
        expect(snapshot.received).toBe(0)
        expect(snapshot.status).toEqual({ '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 })
        expect(snapshot.hosts).toEqual([])
    })
})

describe('scopeMatcher', () => {
    const sessions = [
        { id: 's1', name: 's1', hostPatterns: ['api.example.com'], headers: {}, enabled: true },
        { id: 's2', name: 's2', hostPatterns: ['*.example.com'], headers: {}, enabled: true },
        { id: 's3', name: 's3', hostPatterns: ['static.example.com'], headers: {}, enabled: false }
    ]

    it('matches all', () => {
        const m = scopeMatcher({ kind: 'all' }, sessions)
        expect(m(tx({ host: 'anything.example.com' }))).toBe(true)
    })

    it('matches host exactly', () => {
        const m = scopeMatcher({ kind: 'host', host: 'api.example.com' }, sessions)
        expect(m(tx({ host: 'api.example.com' }))).toBe(true)
        expect(m(tx({ host: 'api.example.com:8080' }))).toBe(false)
        expect(m(tx({ host: 'other.example.com' }))).toBe(false)
    })

    it('matches enabled session by host patterns', () => {
        const m = scopeMatcher({ kind: 'session', id: 's2' }, sessions)
        expect(m(tx({ host: 'sub.api.example.com' }))).toBe(true)
        expect(m(tx({ host: 'other.example.com' }))).toBe(true)
        expect(m(tx({ host: 'example.org' }))).toBe(false)
    })

    it('does not match disabled sessions', () => {
        const m = scopeMatcher({ kind: 'session', id: 's3' }, sessions)
        expect(m(tx({ host: 'static.example.com' }))).toBe(false)
    })

    it('matches project hosts case-insensitively', () => {
        const m = scopeMatcher({ kind: 'project', id: 'p1' }, [], ['API.Example.com', 'Other.com'])
        expect(m(tx({ host: 'api.example.com' }))).toBe(true)
        expect(m(tx({ host: 'other.com' }))).toBe(true)
        expect(m(tx({ host: 'third.com' }))).toBe(false)
    })

    it('unknown session matches nothing', () => {
        const m = scopeMatcher({ kind: 'session', id: 'missing' }, sessions)
        expect(m(tx({ host: 'api.example.com' }))).toBe(false)
    })
})
