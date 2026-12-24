import type { ComposeRequest } from '../../model'
import { withHeader, withPath } from '../../bypass'

export type WsfedSubmodule =
    | 'auth::wsfed.wresult-tampering'
    | 'auth::wsfed.wctx-not-bound'
    | 'auth::wsfed.wreply-open-redirect'
    | 'auth::wsfed.wreply-traversal'
    | 'auth::wsfed.unsigned-wrapped-assertion'
    | 'auth::wsfed.insecure-deserialization'
    | 'auth::wsfed.wctx-leaked-cookie'
    | 'auth::wsfed.logout-csrf'
    | 'auth::wsfed.wtrealm-wreply-allowlist'
    | 'auth::wsfed.wfresh-wauth-ignored'

export const WSFED_SUBMODULES: WsfedSubmodule[] = [
    'auth::wsfed.wresult-tampering',
    'auth::wsfed.wctx-not-bound',
    'auth::wsfed.wreply-open-redirect',
    'auth::wsfed.wreply-traversal',
    'auth::wsfed.unsigned-wrapped-assertion',
    'auth::wsfed.insecure-deserialization',
    'auth::wsfed.wctx-leaked-cookie',
    'auth::wsfed.logout-csrf',
    'auth::wsfed.wtrealm-wreply-allowlist',
    'auth::wsfed.wfresh-wauth-ignored'
]

export function wsfedVariants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        ['WS-Fed: sign-in wa', withPath(request, `${base}?wa=wsignin1.0`)],
        ['WS-Fed: wherereferrer', withHeader(request, 'referer', request.url)]
    ]
}
