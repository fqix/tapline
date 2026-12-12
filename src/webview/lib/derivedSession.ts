import type { Headers, Session, Transaction } from '../../shared/model'

const AUTH_NAME = /authorization|cookie|token|api[-_]?key|auth|session|jwt|secret|signature/i

function parseCookies(header: string): Record<string, string> {
    const cookies: Record<string, string> = {}
    for (const part of header.split(';')) {
        const at = part.indexOf('=')
        if (at <= 0) continue
        const name = part.slice(0, at).trim()
        if (name) cookies[name] = part.slice(at + 1).trim()
    }
    return cookies
}

/** Session derived from a captured request: auth headers, cookies and token query params. */
export function sessionFromTransaction(t: Transaction): Session {
    const headers: Headers = {}
    const cookies: Record<string, string> = {}
    for (const [name, value] of Object.entries(t.requestHeaders)) {
        if (name.toLowerCase() === 'cookie') Object.assign(cookies, parseCookies(value))
        else if (AUTH_NAME.test(name)) headers[name] = value
    }
    const queryParams: Record<string, string> = {}
    let pathname = t.path.split('?')[0]
    try {
        const url = new URL(t.url)
        pathname = url.pathname
        for (const [name, value] of url.searchParams)
            if (AUTH_NAME.test(name)) queryParams[name] = value
    } catch {
        // Non-URL request (e.g. CONNECT): the path fallback above still names the session.
    }
    const applied: Headers = { ...headers }
    const cookieHeader = Object.entries(cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join('; ')
    if (cookieHeader) applied.Cookie = cookieHeader
    return {
        id: `derived-${t.id}`,
        name: `${t.host}${pathname}`,
        hostPatterns: [t.host],
        headers: applied,
        enabled: true,
        credentials: { headers, cookies, queryParams },
        requestOriginalId: t.id,
        timestamp: t.timestamp,
        method: t.method,
        host: t.host
    }
}
