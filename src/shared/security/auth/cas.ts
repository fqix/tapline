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
