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
