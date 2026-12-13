import { describe, expect, it } from 'vitest'
import {
    applySessionAuth,
    clearAllSessions,
    clearHostSessions,
    clearSession,
    dedupeSessions,
    isAuthName,
    nextSessionEntry,
    sessionAuth,
    sessionsInScope,
    type ComposeRequest,
    type Session
} from '../../shared/model'

const session = (overrides: Partial<Session> = {}): Session => ({
    id: 's1',
    name: 'one',
    hostPatterns: ['api.example.com'],
    headers: { Authorization: 'Bearer aaa', 'X-Api-Key': 'key-1', 'User-Agent': 'agent' },
    enabled: true,
    ...overrides
})

const request = (overrides: Partial<ComposeRequest> = {}): ComposeRequest => ({
    url: 'https://api.example.com/v1/me?access_token=orig&page=2',
    method: 'GET',
    headers: {
        Authorization: 'Bearer orig',
        Cookie: 'session=orig; theme=dark',
        'User-Agent': 'agent'
    },
    body: '',
    ...overrides
})

describe('session auth', () => {
    it('keeps only the auth method from headers, cookies and query params', () => {
        const auth = sessionAuth(
            session({
                headers: {
                    Authorization: 'Bearer aaa',
                    'X-Api-Key': 'key-1',
                    'User-Agent': 'agent',
                    Cookie: 'session=abc; theme=dark; connect.sid=xyz'
                },
                credentials: {
                    headers: { 'X-Auth-Token': 'tok' },
                    cookies: { theme: 'dark', jwt: 'j.w.t' },
                    queryParams: { access_token: 'q1', page: '2' }
                }
            })
        )
        expect(auth.headers).toEqual({
            Authorization: 'Bearer aaa',
            'X-Api-Key': 'key-1',
            'X-Auth-Token': 'tok'
        })
        expect(auth.cookies).toEqual({ session: 'abc', 'connect.sid': 'xyz', jwt: 'j.w.t' })
        expect(auth.queryParams).toEqual({ access_token: 'q1' })
    })

    it('recognises auth names and rejects unrelated ones', () => {
        for (const name of ['Authorization', 'X-Api-Key', 'api_key', 'access_token', 'JWT'])
            expect(isAuthName(name)).toBe(true)
        for (const name of ['User-Agent', 'Accept', 'Content-Type', 'theme'])
            expect(isAuthName(name)).toBe(false)
    })

    it('replace strips the request auth and applies only the session auth', () => {
        const next = applySessionAuth(request(), session(), true)
        expect(next.headers.Authorization).toBe('Bearer aaa')
        expect(next.headers['X-Api-Key']).toBe('key-1')
        expect(next.headers['User-Agent']).toBe('agent')
        expect(next.headers.Cookie).toBe('theme=dark')
        const url = new URL(next.url)
        expect(url.searchParams.get('access_token')).toBeNull()
        expect(url.searchParams.get('page')).toBe('2')
    })

    it('replace with no session sends unauthenticated', () => {
        const next = applySessionAuth(request(), undefined, true)
        expect(next.headers.Authorization).toBeUndefined()
        expect(next.headers.Cookie).toBe('theme=dark')
        expect(new URL(next.url).searchParams.get('access_token')).toBeNull()
    })

    it('merge adds session auth without stripping the request auth', () => {
        const next = applySessionAuth(
            request({ headers: { 'User-Agent': 'agent' } }),
            session({
                credentials: {
                    headers: {},
                    cookies: {},
                    queryParams: { access_token: 'q1' }
                }
            })
        )
        expect(next.headers.Authorization).toBe('Bearer aaa')
        expect(new URL(next.url).searchParams.get('access_token')).toBe('q1')
        expect(new URL(next.url).searchParams.get('page')).toBe('2')
    })
})

describe('dedupeSessions', () => {
    it('drops duplicate ids and duplicate auth fingerprints, keeping the first', () => {
        const first = session()
        const dupeId = session({ name: 'other', headers: { Authorization: 'Bearer bbb' } })
        const dupeAuth = session({ id: 's2', name: 'renamed' })
        const different = session({
            id: 's3',
            headers: { Authorization: 'Bearer bbb', 'User-Agent': 'agent' }
        })
        expect(dedupeSessions([first, dupeId, dupeAuth, different])).toEqual([first, different])
    })

    it('scopes sessions to a host, with empty patterns matching all', () => {
        const scoped = session()
        const everywhere = session({
            id: 'all',
            hostPatterns: [],
            headers: { Authorization: 'Bearer everywhere' }
        })
        const disabled = session({ id: 'off', enabled: false })
        const other = session({
            id: 'other',
            hostPatterns: ['other.net'],
            headers: { Authorization: 'Bearer other' }
        })
        expect(sessionsInScope([scoped, everywhere, disabled, other], 'api.example.com')).toEqual([
            scoped,
            everywhere
        ])
        expect(sessionsInScope([scoped, disabled], 'static.example.com')).toEqual([])
    })
})

describe('clear helpers', () => {
    it('clearAllSessions empties the collection', () => {
        expect(clearAllSessions()).toEqual([])
    })

    it('clearHostSessions removes every session belonging to the host', () => {
        const other = session({
            id: 'other',
            hostPatterns: ['other.net'],
            headers: { Authorization: 'Bearer other' }
        })
        expect(clearHostSessions([session(), other], 'api.example.com')).toEqual([other])
    })

    it('clearHostSessions keeps a wildcard session (no patterns) for other hosts', () => {
        const wildcard = session({ id: 'wild', hostPatterns: [] })
        expect(clearHostSessions([session(), wildcard], 'api.example.com')).toEqual([wildcard])
    })

    it('clearSession removes only the session with the id', () => {
        const other = session({
            id: 'other',
            hostPatterns: ['other.net'],
            headers: { Authorization: 'Bearer other' }
        })
        expect(clearSession([session(), other], 's1')).toEqual([other])
    })
})

describe('nextSessionEntry', () => {
    it('never duplicates a transaction already sent to Sessions', () => {
        const t = { id: 't1', host: 'api.example.com' }
        const first = nextSessionEntry([], t)
        expect(nextSessionEntry([first], t)).toBe(first)
        expect(nextSessionEntry([first], { id: 't2', host: 'api.example.com' }).label).toBe('#2')
        // After clearing #1 the surviving #2 must not be reused for a new entry.
        const second = nextSessionEntry([first], { id: 't2', host: 'api.example.com' })
        expect(nextSessionEntry([second], { id: 't3', host: 'api.example.com' }).label).toBe('#3')
    })
})
