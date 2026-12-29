import type { ComposeRequest, Transaction } from '../../model'
import { withHeader } from '../../bypass'

export type CommonSubmodule =
    | 'common.non-constant-time-compare'
    | 'common.case-insensitive-validation'
    | 'common.duplicate-auth-headers'
    | 'common.token-multiple-transports'
    | 'common.token-existence-enumeration'
    | 'common.cors-credentials'
    | 'common.cached-token-responses'
    | 'common.tokens-in-logs-referer'

export const COMMON_SUBMODULES: CommonSubmodule[] = [
    'common.non-constant-time-compare',
    'common.case-insensitive-validation',
    'common.duplicate-auth-headers',
    'common.token-multiple-transports',
    'common.token-existence-enumeration',
    'common.cors-credentials',
    'common.cached-token-responses',
    'common.tokens-in-logs-referer'
]

export function commonVariants(request: ComposeRequest): [string, ComposeRequest][] {
    return []
}

export function commonNonConstantTimeCompare(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Common: non-constant-time signature compare',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.dummysig'
            )
        ]
    ]
}

export function commonCaseInsensitiveValidation(
    request: ComposeRequest
): [string, ComposeRequest][] {
    return [
        [
            'Common: case-insensitive token validation',
            withHeader(
                request,
                'authorization',
                'bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.sig'
            )
        ]
    ]
}

export function commonDuplicateAuthHeaders(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Common: duplicate Authorization headers',
            {
                ...request,
                headers: {
                    ...request.headers,
                    Authorization: 'Bearer valid_token',
                    authorization: 'Bearer attacker_token'
                }
            }
        ]
    ]
}

export function commonTokenMultipleTransports(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('access_token', 'token_in_query')
    return [
        [
            'Common: token accepted in multiple transports',
            {
                ...request,
                url: url.toString(),
                headers: {
                    ...request.headers,
                    authorization: 'Bearer token_in_header',
                    cookie: 'token=token_in_cookie'
                }
            }
        ]
    ]
}

export function commonTokenExistenceEnumeration(
    request: ComposeRequest
): [string, ComposeRequest][] {
    return [
        [
            'Common: token existence enumeration',
            withHeader(request, 'authorization', 'Bearer nonexistent_token')
        ]
    ]
}

export function commonCorsCredentials(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Common: CORS * with credentials',
            { ...request, headers: { ...request.headers, origin: 'https://{{OUT-OF-BAND}}' } }
        ]
    ]
}

export function commonCachedTokenResponses(request: ComposeRequest): [string, ComposeRequest][] {
    return [['Common: cached token responses', request]]
}

export function commonTokensInLogsReferer(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Common: tokens in logs/Referer',
            { ...request, headers: { ...request.headers, referer: request.url } }
        ]
    ]
}

export function categorizedCommonVariants(
    request: ComposeRequest,
    module: 'common' | CommonSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const is = (sub: CommonSubmodule) => module === 'common' || module === sub
    const allEnabled = module === 'common'
    const check = (sub: CommonSubmodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [CommonSubmodule, () => [string, ComposeRequest][]][] = [
        ['common.non-constant-time-compare', () => commonNonConstantTimeCompare(request)],
        ['common.case-insensitive-validation', () => commonCaseInsensitiveValidation(request)],
        ['common.duplicate-auth-headers', () => commonDuplicateAuthHeaders(request)],
        ['common.token-multiple-transports', () => commonTokenMultipleTransports(request)],
        ['common.token-existence-enumeration', () => commonTokenExistenceEnumeration(request)],
        ['common.cors-credentials', () => commonCorsCredentials(request)],
        ['common.cached-token-responses', () => commonCachedTokenResponses(request)],
        ['common.tokens-in-logs-referer', () => commonTokensInLogsReferer(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }
    return variants
}

/** Detect which cross-cutting submodules apply to a captured transaction. */
export function detectCommonSubmodules(t: Transaction): string[] {
    const subs: string[] = []
    const all = { ...(t.requestHeaders ?? {}), ...(t.responseHeaders ?? {}) }
    const authz = String(all['authorization'] ?? all['Authorization'] ?? '')
    const body = `${t.requestBody ?? ''}\n${t.responseBody ?? ''}`
    const url = t.url?.toLowerCase() ?? ''
    const cookie = String(all['cookie'] ?? all['Cookie'] ?? '')
    const acao = String(
        all['access-control-allow-origin'] ?? all['Access-Control-Allow-Origin'] ?? ''
    )
    const acac = String(
        all['access-control-allow-credentials'] ?? all['Access-Control-Allow-Credentials'] ?? ''
    )

    const authzCount = Object.keys(all).filter((k) => k.toLowerCase() === 'authorization').length
    if (authzCount > 1) subs.push('common.duplicate-auth-headers')
    if (/token=|access_token=|id_token=|bearer/i.test(url) && /cookie/i.test(cookie))
        subs.push('common.token-multiple-transports')
    if (acao === '*' && acac === 'true') subs.push('common.cors-credentials')
    if (/referer/i.test(Object.keys(all).join(',')) && /token|bearer/i.test(body))
        subs.push('common.tokens-in-logs-referer')
    return subs
}
