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

export function categorizedWsfedVariants(
    request: ComposeRequest,
    module: 'auth::wsfed' | WsfedSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::wsfed'
    const is = (sub: WsfedSubmodule) => module === 'auth::wsfed' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)
    const base = new URL(request.url).pathname

    if (is('auth::wsfed.wreply-open-redirect') && check('auth::wsfed.wreply-open-redirect'))
        add(
            'WS-Fed: wreply open redirect',
            withPath(request, `${base}?wa=wsignin1.0&wreply=https://evil.example`)
        )
    if (is('auth::wsfed.wreply-traversal') && check('auth::wsfed.wreply-traversal'))
        add(
            'WS-Fed: wreply traversal',
            withPath(request, `${base}?wa=wsignin1.0&wreply=https://example.com/../admin`)
        )

    return variants
}
