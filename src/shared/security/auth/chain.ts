import type { ComposeRequest } from '../../model'
import { withoutHeader, withHeader } from '../../bypass'

export type ChainSubmodule =
    | 'auth::chain.aud-not-validated'
    | 'auth::chain.id-token-as-access-token'
    | 'auth::chain.saml-as-oidc-token'
    | 'auth::chain.authnrequest-to-oidc'
    | 'auth::chain.cross-tenant'
    | 'auth::chain.role-escalation'
    | 'auth::chain.subject-confusion'
    | 'auth::chain.logout-not-propagated'
    | 'auth::chain.insecure-sso-cookies'
    | 'auth::chain.token-exchange-confusion'

export const CHAIN_SUBMODULES: ChainSubmodule[] = [
    'auth::chain.aud-not-validated',
    'auth::chain.id-token-as-access-token',
    'auth::chain.saml-as-oidc-token',
    'auth::chain.authnrequest-to-oidc',
    'auth::chain.cross-tenant',
    'auth::chain.role-escalation',
    'auth::chain.subject-confusion',
    'auth::chain.logout-not-propagated',
    'auth::chain.insecure-sso-cookies',
    'auth::chain.token-exchange-confusion'
]

export function chainVariants(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        ['Chain: drop secondary auth', withoutHeader(request, 'authorization')],
        ['Chain: clear cookies', withHeader(request, 'cookie', '')]
    ]
}

export function categorizedChainVariants(
    request: ComposeRequest,
    module: 'auth::chain' | ChainSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::chain'
    const is = (sub: ChainSubmodule) => module === 'auth::chain' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)

    if (is('auth::chain.id-token-as-access-token') && check('auth::chain.id-token-as-access-token'))
        add(
            'Chain: id_token as access token',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.sig'
            )
        )
    if (is('auth::chain.cross-tenant') && check('auth::chain.cross-tenant'))
        add(
            'Chain: cross-tenant token',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsInRlbmFudCI6Im90aGVyIn0.sig'
            )
        )

    return variants
}
