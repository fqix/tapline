import type { ComposeRequest } from '../../model'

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

export function categorizedCommonVariants(
    request: ComposeRequest,
    module: 'auth::common' | CommonSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::common'
    const is = (sub: CommonSubmodule) => module === 'auth::common' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)

    if (is('auth::common.duplicate-auth-headers') && check('auth::common.duplicate-auth-headers'))
        add('Common: duplicate Authorization headers', {
            ...request,
            headers: {
                ...request.headers,
                Authorization: request.headers['authorization'] || '',
                authorization: request.headers['authorization'] || ''
            }
        })

    return variants
}
