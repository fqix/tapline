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
