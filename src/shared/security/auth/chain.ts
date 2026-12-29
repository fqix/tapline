import type { ComposeRequest, Transaction } from '../../model'
import { withoutHeader, withHeader, withPath } from '../../bypass'

export type ChainSubmodule =
    | 'chain.aud-not-validated'
    | 'chain.id-token-as-access-token'
    | 'chain.saml-as-oidc-token'
    | 'chain.authnrequest-to-oidc'
    | 'chain.cross-tenant'
    | 'chain.role-escalation'
    | 'chain.subject-confusion'
    | 'chain.logout-not-propagated'
    | 'chain.insecure-sso-cookies'
    | 'chain.token-exchange-confusion'

export const CHAIN_SUBMODULES: ChainSubmodule[] = [
    'chain.aud-not-validated',
    'chain.id-token-as-access-token',
    'chain.saml-as-oidc-token',
    'chain.authnrequest-to-oidc',
    'chain.cross-tenant',
    'chain.role-escalation',
    'chain.subject-confusion',
    'chain.logout-not-propagated',
    'chain.insecure-sso-cookies',
    'chain.token-exchange-confusion'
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
    module: 'chain' | ChainSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const is = (sub: ChainSubmodule) => module === 'chain' || module === sub
    const allEnabled = module === 'chain'
    const check = (sub: ChainSubmodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [ChainSubmodule, () => [string, ComposeRequest][]][] = [
        ['chain.aud-not-validated', () => chainAudNotValidated(request)],
        ['chain.id-token-as-access-token', () => chainIdTokenAsAccessToken(request)],
        ['chain.saml-as-oidc-token', () => chainSamlAsOidcToken(request)],
        ['chain.authnrequest-to-oidc', () => chainAuthnRequestToOidc(request)],
        ['chain.cross-tenant', () => chainCrossTenant(request)],
        ['chain.role-escalation', () => chainRoleEscalation(request)],
        ['chain.subject-confusion', () => chainSubjectConfusion(request)],
        ['chain.logout-not-propagated', () => chainLogoutNotPropagated(request)],
        ['chain.insecure-sso-cookies', () => chainInsecureSsoCookies(request)],
        ['chain.token-exchange-confusion', () => chainTokenExchangeConfusion(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }
    return variants
}

/** Detect which SSO chain submodules apply to a captured transaction. */
export function detectChainSubmodules(t: Transaction): string[] {
    const subs: string[] = []
    const all = { ...(t.requestHeaders ?? {}), ...(t.responseHeaders ?? {}) }
    const authz = String(all['authorization'] ?? all['Authorization'] ?? '')
    const body = `${t.requestBody ?? ''}\n${t.responseBody ?? ''}`
    const url = t.url?.toLowerCase() ?? ''
    const cookie = String(all['cookie'] ?? all['Cookie'] ?? '')

    const jwtLike =
        /eyJ[\w-]+\.[\w-]+\.[\w-]*/.test(authz) || /eyJ[\w-]+\.[\w-]+\.[\w-]*/.test(cookie)
    const samlLike = /SAMLAssertion|SAMLResponse/i.test(body)
    const oidcLike = /access_token|openid-configuration|id_token/i.test(body)

    if (/cookie/i.test(Object.keys(all).join(',')) && t.scheme !== 'https')
        subs.push('chain.insecure-sso-cookies')

    if (!jwtLike && !samlLike && !oidcLike) return subs

    if (jwtLike && /aud/i.test(body) === false) subs.push('chain.aud-not-validated')
    if (jwtLike && /access_token/.test(authz) && /id_token/.test(authz) === false)
        subs.push('chain.id-token-as-access-token')
    if (samlLike && oidcLike) subs.push('chain.saml-as-oidc-token')
    if (/AuthnRequest/i.test(body) && /oidc|openid/i.test(url))
        subs.push('chain.authnrequest-to-oidc')
    if (/tenant|realm/i.test(url) && /cross/i.test(body)) subs.push('chain.cross-tenant')
    if (/act=|may_act/i.test(body) || /role=escalat/i.test(body)) subs.push('chain.role-escalation')
    if (/sub=/i.test(body) && /subject/i.test(body) === false) subs.push('chain.subject-confusion')
    if (/logout/i.test(url) && /logout/.test(body) === false)
        subs.push('chain.logout-not-propagated')
    if (/cookie/i.test(Object.keys(all).join(',')) && t.scheme !== 'https')
        subs.push('chain.insecure-sso-cookies')
    if (/token_exchange|grant_type=urn/i.test(body)) subs.push('chain.token-exchange-confusion')
    return subs
}
