import type { ComposeRequest } from '../../model'
import { withoutHeader, withHeader, withPath } from '../../bypass'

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

export function chainAudNotValidated(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: aud not validated across services',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJvdGhlci1zZXJ2aWNlIn0.sig'
            )
        ]
    ]
}

export function chainIdTokenAsAccessToken(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: ID token used as access token',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsImlzcyI6Imh0dHBzOi8vaWRwLmV4YW1wbGUiLCJhdWQiOiJjbGllbnQifQ.sig'
            )
        ]
    ]
}

export function chainSamlAsOidcToken(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: SAML assertion as OIDC token',
            withHeader(
                request,
                'authorization',
                'Bearer PHNhbWw6QXNzZXJ0aW9uIHhtbG5zOnNhbWw9InVybjpvYXNpczpuYW1lczp0YzpTQU1MOjIuMDphc3NlcnRpb24iPjwvc2FtbDpBc3NlcnRpb24+'
            )
        ]
    ]
}

export function chainAuthnRequestToOidc(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'Chain: AuthnRequest to OIDC endpoint',
            {
                ...request,
                method: 'POST',
                body: '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"/>',
                headers: { ...request.headers, 'content-type': 'application/xml' }
            }
        ]
    ]
}

export function chainCrossTenant(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: cross-tenant token acceptance',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsInRlbmFudCI6ImZvcmVpZ24ifQ.sig'
            )
        ]
    ]
}

export function chainRoleEscalation(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: role escalation via act/may_act',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsImFjdCI6eyJzdWIiOiJhZG1pbiJ9fQ.sig'
            )
        ]
    ]
}

export function chainSubjectConfusion(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: subject confusion across protocols',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsInN1YiI6ImF0dGFja2VyIn0.sig'
            )
        ]
    ]
}

export function chainLogoutNotPropagated(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [['Chain: logout not propagated', withPath(request, `${base}?logout=true`)]]
}

export function chainInsecureSsoCookies(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: insecure SSO cookies',
            {
                ...request,
                headers: { ...request.headers, cookie: 'sso_token=admin; Secure; HttpOnly' }
            }
        ]
    ]
}

export function chainTokenExchangeConfusion(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'Chain: token exchange type confusion',
            withHeader(request, 'authorization', 'Bearer exchanged_token')
        ]
    ]
}

export function categorizedChainVariants(
    request: ComposeRequest,
    module: 'auth::chain' | ChainSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const is = (sub: ChainSubmodule) => module === 'auth::chain' || module === sub
    const allEnabled = module === 'auth::chain'
    const check = (sub: ChainSubmodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [ChainSubmodule, () => [string, ComposeRequest][]][] = [
        ['auth::chain.aud-not-validated', () => chainAudNotValidated(request)],
        ['auth::chain.id-token-as-access-token', () => chainIdTokenAsAccessToken(request)],
        ['auth::chain.saml-as-oidc-token', () => chainSamlAsOidcToken(request)],
        ['auth::chain.authnrequest-to-oidc', () => chainAuthnRequestToOidc(request)],
        ['auth::chain.cross-tenant', () => chainCrossTenant(request)],
        ['auth::chain.role-escalation', () => chainRoleEscalation(request)],
        ['auth::chain.subject-confusion', () => chainSubjectConfusion(request)],
        ['auth::chain.logout-not-propagated', () => chainLogoutNotPropagated(request)],
        ['auth::chain.insecure-sso-cookies', () => chainInsecureSsoCookies(request)],
        ['auth::chain.token-exchange-confusion', () => chainTokenExchangeConfusion(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }
    return variants
}
