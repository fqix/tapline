import type { ComposeRequest } from '../../model'
import { withHeader } from '../../bypass'

export type CommonSubmodule =
    | 'auth::common.non-constant-time-compare'
    | 'auth::common.case-insensitive-validation'
    | 'auth::common.duplicate-auth-headers'
    | 'auth::common.token-multiple-transports'
    | 'auth::common.token-existence-enumeration'
    | 'auth::common.cors-credentials'
    | 'auth::common.cached-token-responses'
    | 'auth::common.tokens-in-logs-referer'

export const COMMON_SUBMODULES: CommonSubmodule[] = [
    'auth::common.non-constant-time-compare',
    'auth::common.case-insensitive-validation',
    'auth::common.duplicate-auth-headers',
    'auth::common.token-multiple-transports',
    'auth::common.token-existence-enumeration',
    'auth::common.cors-credentials',
    'auth::common.cached-token-responses',
    'auth::common.tokens-in-logs-referer'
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
    module: 'auth::common' | CommonSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const is = (sub: CommonSubmodule) => module === 'auth::common' || module === sub
    const allEnabled = module === 'auth::common'
    const check = (sub: CommonSubmodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [CommonSubmodule, () => [string, ComposeRequest][]][] = [
        ['auth::common.non-constant-time-compare', () => commonNonConstantTimeCompare(request)],
        [
            'auth::common.case-insensitive-validation',
            () => commonCaseInsensitiveValidation(request)
        ],
        ['auth::common.duplicate-auth-headers', () => commonDuplicateAuthHeaders(request)],
        ['auth::common.token-multiple-transports', () => commonTokenMultipleTransports(request)],
        [
            'auth::common.token-existence-enumeration',
            () => commonTokenExistenceEnumeration(request)
        ],
        ['auth::common.cors-credentials', () => commonCorsCredentials(request)],
        ['auth::common.cached-token-responses', () => commonCachedTokenResponses(request)],
        ['auth::common.tokens-in-logs-referer', () => commonTokensInLogsReferer(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }
    return variants
}
