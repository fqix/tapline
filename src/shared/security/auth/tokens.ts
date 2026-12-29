/** Shared token extraction / encoding helpers for security test variants. */

/** Base64url-encode without padding. */
export function base64urlEncode(data: string | Uint8Array): string {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Base64url-decode (padding optional). */
export function base64urlDecode(str: string): string {
    let s = str.replace(/-/g, '+').replace(/_/g, '/')
    while (s.length % 4) s += '='
    return atob(s)
}

/** Extract a JWT from a request: header → cookie → query → body. Returns the raw token string or null. */
export function extractJwt(request: {
    headers?: Record<string, string>
    url: string
    body?: string
}): string | null {
    const headers = request.headers ?? {}
    // 1. Authorization header
    const auth = headers['authorization'] || headers['Authorization']
    if (auth) {
        const m = auth.match(/Bearer\s+(\S+)/i)
        if (m) return m[1]
    }
    // 2. Cookie
    const cookie = headers['cookie'] || headers['Cookie']
    if (cookie) {
        for (const part of cookie.split(';')) {
            const [name, ...rest] = part.trim().split('=')
            const val = rest.join('=')
            if (val && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(val)) return val
        }
    }
    // 3. Query param
    try {
        const url = new URL(request.url)
        for (const [k, v] of url.searchParams.entries()) {
            if (
                /token|jwt|access_token|id_token/i.test(k) &&
                /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(v)
            )
                return v
        }
    } catch {
        /* ignore */
    }
    // 4. Body
    if (request.body) {
        const m = request.body.match(
            /(?:token|jwt|access_token|id_token)["']?\s*[:=]\s*["']?([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)/i
        )
        if (m) return m[1]
    }
    return null
}

/** Decode a JWT into { header, payload, signature }. */
export function decodeJwt(
    token: string
): { header: Record<string, unknown>; payload: Record<string, unknown>; signature: string } | null {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    try {
        const header = JSON.parse(base64urlDecode(parts[0]))
        const payload = JSON.parse(base64urlDecode(parts[1]))
        return { header, payload, signature: parts[2] }
    } catch {
        return null
    }
}

/** Encode a JWT from header, payload, and signature. */
export function encodeJwt(
    header: Record<string, unknown>,
    payload: Record<string, unknown>,
    signature: string
): string {
    return `${base64urlEncode(JSON.stringify(header))}.${base64urlEncode(JSON.stringify(payload))}.${signature}`
}

/** Replace a JWT in a request at the same location it was found. */
export function replaceJwt(
    request: { headers: Record<string, string>; url: string; body: string; method: string },
    original: string,
    replacement: string
): { headers: Record<string, string>; url: string; body: string; method: string } {
    const result = { ...request, headers: { ...request.headers }, body: request.body ?? '' }
    // Authorization header
    const authKey = Object.keys(result.headers).find((k) => k.toLowerCase() === 'authorization')
    if (authKey && result.headers[authKey].includes(original)) {
        result.headers[authKey] = result.headers[authKey].replace(original, replacement)
        return result
    }
    // Cookie
    const cookieKey = Object.keys(result.headers).find((k) => k.toLowerCase() === 'cookie')
    if (cookieKey && result.headers[cookieKey].includes(original)) {
        result.headers[cookieKey] = result.headers[cookieKey].replace(original, replacement)
        return result
    }
    // Query
    try {
        const url = new URL(result.url)
        for (const [k, v] of url.searchParams.entries()) {
            if (v === original) {
                url.searchParams.set(k, replacement)
                result.url = url.toString()
                return result
            }
        }
    } catch {
        /* ignore */
    }
    // Body
    if (result.body && result.body.includes(original)) {
        result.body = result.body.replace(original, replacement)
        return result
    }
    return result
}

/** Sign a JWT payload with HS256 using the given secret (async, uses Web Crypto). */
export async function signJwtHs256(
    header: Record<string, unknown>,
    payload: Record<string, unknown>,
    secret: string
): Promise<string> {
    const h = base64urlEncode(JSON.stringify(header))
    const p = base64urlEncode(JSON.stringify(payload))
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    )
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${h}.${p}`))
    const bytes = new Uint8Array(sig)
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return `${h}.${p}.${b64}`
}

/** Create an unsigned (alg:none) JWT. */
export function signJwtNone(
    header: Record<string, unknown>,
    payload: Record<string, unknown>
): string {
    return `${base64urlEncode(JSON.stringify(header))}.${base64urlEncode(JSON.stringify(payload))}.`
}

/** Extract cookies from a Cookie header. */
export function extractCookies(header: string): { name: string; value: string }[] {
    if (!header) return []
    return header
        .split(';')
        .map((part) => {
            const [name, ...rest] = part.trim().split('=')
            return { name: name.trim(), value: rest.join('=').trim() }
        })
        .filter((c) => c.name)
}

/** Find an auth-related cookie (common names first, then heuristic). */
export function findAuthCookie(
    cookies: { name: string; value: string }[]
): { name: string; value: string } | null {
    const common = [
        'session',
        'token',
        'jwt',
        'auth',
        'access_token',
        'id_token',
        'sid',
        'PHPSESSID',
        'JSESSIONID',
        'connect.sid'
    ]
    for (const name of common) {
        const found = cookies.find((c) => c.name.toLowerCase() === name.toLowerCase())
        if (found) return found
    }
    for (const c of cookies) {
        if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(c.value)) return c // JWT
        try {
            JSON.parse(base64urlDecode(c.value))
            return c
        } catch {
            /* not json */
        }
        try {
            JSON.parse(atob(c.value))
            return c
        } catch {
            /* not base64 json */
        }
    }
    return null
}

/** Replace a cookie value in a Cookie header. */
export function replaceCookie(header: string, name: string, newValue: string): string {
    return header
        .split(';')
        .map((part) => {
            const [n, ...rest] = part.trim().split('=')
            if (n.trim() === name) return `${n.trim()}=${newValue}`
            return part.trim()
        })
        .join('; ')
}

/** Decode a cookie value (try base64url, base64, URL decode). */
export function decodeCookieValue(value: string): string | null {
    try {
        return base64urlDecode(value)
    } catch {
        /* ignore */
    }
    try {
        return atob(value)
    } catch {
        /* ignore */
    }
    try {
        return decodeURIComponent(value)
    } catch {
        /* ignore */
    }
    return null
}

/** Encode a cookie value as base64url. */
export function encodeCookieValue(value: string): string {
    return base64urlEncode(value)
}

/** Extract a form field from a body or query string. */
export function extractFormField(bodyOrQuery: string, fieldName: string): string | null {
    const params = new URLSearchParams(bodyOrQuery)
    return params.get(fieldName)
}

/** Replace a form field in a body or query string. */
export function replaceFormField(bodyOrQuery: string, fieldName: string, newValue: string): string {
    const params = new URLSearchParams(bodyOrQuery)
    params.set(fieldName, newValue)
    return params.toString()
}
