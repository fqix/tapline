import type { ComposeRequest } from '../../model'
import { withPath } from '../../bypass'

export type CasSubmodule =
    | 'auth::cas.ticket-replay'
    | 'auth::cas.long-lived-ticket'
    | 'auth::cas.login-csrf'
    | 'auth::cas.service-path-traversal'
    | 'auth::cas.service-origin-change'
    | 'auth::cas.pgturl-ssrf'
    | 'auth::cas.ticket-path-traversal'
    | 'auth::cas.renew-ignored'
    | 'auth::cas.gateway-leaks-auth'
    | 'auth::cas.ticket-validation-no-tls'

export const CAS_SUBMODULES: CasSubmodule[] = [
    'auth::cas.ticket-replay',
    'auth::cas.long-lived-ticket',
    'auth::cas.login-csrf',
    'auth::cas.service-path-traversal',
    'auth::cas.service-origin-change',
    'auth::cas.pgturl-ssrf',
    'auth::cas.ticket-path-traversal',
    'auth::cas.renew-ignored',
    'auth::cas.gateway-leaks-auth',
    'auth::cas.ticket-validation-no-tls'
]

export function casVariants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        ['CAS: service ticket', withPath(request, `${base}?ticket=ST-fake`)],
        ['CAS: renew', withPath(request, `${base}?ticket=ST-fake&renew=true`)]
    ]
}

export function categorizedCasVariants(
    request: ComposeRequest,
    module: 'auth::cas' | CasSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::cas'
    const is = (sub: CasSubmodule) => module === 'auth::cas' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)
    const base = new URL(request.url).pathname

    if (is('auth::cas.service-path-traversal') && check('auth::cas.service-path-traversal'))
        add(
            'CAS: service path traversal',
            withPath(request, `${base}?service=https://evil.example`)
        )
    if (is('auth::cas.pgturl-ssrf') && check('auth::cas.pgturl-ssrf'))
        add('CAS: pgtUrl SSRF', withPath(request, `${base}?pgtUrl=http://127.0.0.1`))

    return variants
}
