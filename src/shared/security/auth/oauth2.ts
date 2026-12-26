import type { ComposeRequest } from '../../model'
import { withHeader, withPath } from '../../bypass'
import { extractFormField, replaceFormField } from './tokens'

export type OAuth2Submodule =
    | 'auth::oauth2_oidc.redirect-uri-traversal'
    | 'auth::oauth2_oidc.redirect-uri-subdomain'
    | 'auth::oauth2_oidc.redirect-uri-scheme-port'
    | 'auth::oauth2_oidc.redirect-uri-param-pollution'
    | 'auth::oauth2_oidc.redirect-uri-loose-match'
    | 'auth::oauth2_oidc.reusable-code'
    | 'auth::oauth2_oidc.long-lived-code'
    | 'auth::oauth2_oidc.code-other-client'
    | 'auth::oauth2_oidc.code-other-redirect'
    | 'auth::oauth2_oidc.code-other-user'
    | 'auth::oauth2_oidc.missing-pkce'
    | 'auth::oauth2_oidc.weak-pkce'
    | 'auth::oauth2_oidc.pkce-downgrade'
    | 'auth::oauth2_oidc.missing-state'
    | 'auth::oauth2_oidc.predictable-state'
    | 'auth::oauth2_oidc.missing-nonce'
    | 'auth::oauth2_oidc.id-token-aud-azp'
    | 'auth::oauth2_oidc.id-token-alg-none'
    | 'auth::oauth2_oidc.scope-elevation'
    | 'auth::oauth2_oidc.scope-not-validated'
    | 'auth::oauth2_oidc.implicit-flow'
    | 'auth::oauth2_oidc.response-mode-leak'
    | 'auth::oauth2_oidc.client-auth-none'
    | 'auth::oauth2_oidc.client-secret-in-url'
    | 'auth::oauth2_oidc.no-refresh-rotation'
    | 'auth::oauth2_oidc.refresh-after-revocation'
    | 'auth::oauth2_oidc.refresh-reuse-detection'
    | 'auth::oauth2_oidc.open-redirect-post-logout'
    | 'auth::oauth2_oidc.prompt-none'
    | 'auth::oauth2_oidc.max-age-auth-time'
    | 'auth::oauth2_oidc.open-dcr'
    | 'auth::oauth2_oidc.untrusted-request-uri'

export const OAUTH2_SUBMODULES: OAuth2Submodule[] = [
    'auth::oauth2_oidc.redirect-uri-traversal',
    'auth::oauth2_oidc.redirect-uri-subdomain',
    'auth::oauth2_oidc.redirect-uri-scheme-port',
    'auth::oauth2_oidc.redirect-uri-param-pollution',
    'auth::oauth2_oidc.redirect-uri-loose-match',
    'auth::oauth2_oidc.reusable-code',
    'auth::oauth2_oidc.long-lived-code',
    'auth::oauth2_oidc.code-other-client',
    'auth::oauth2_oidc.code-other-redirect',
    'auth::oauth2_oidc.code-other-user',
    'auth::oauth2_oidc.missing-pkce',
    'auth::oauth2_oidc.weak-pkce',
    'auth::oauth2_oidc.pkce-downgrade',
    'auth::oauth2_oidc.missing-state',
    'auth::oauth2_oidc.predictable-state',
    'auth::oauth2_oidc.missing-nonce',
    'auth::oauth2_oidc.id-token-aud-azp',
    'auth::oauth2_oidc.id-token-alg-none',
    'auth::oauth2_oidc.scope-elevation',
    'auth::oauth2_oidc.scope-not-validated',
    'auth::oauth2_oidc.implicit-flow',
    'auth::oauth2_oidc.response-mode-leak',
    'auth::oauth2_oidc.client-auth-none',
    'auth::oauth2_oidc.client-secret-in-url',
    'auth::oauth2_oidc.no-refresh-rotation',
    'auth::oauth2_oidc.refresh-after-revocation',
    'auth::oauth2_oidc.refresh-reuse-detection',
    'auth::oauth2_oidc.open-redirect-post-logout',
    'auth::oauth2_oidc.prompt-none',
    'auth::oauth2_oidc.max-age-auth-time',
    'auth::oauth2_oidc.open-dcr',
    'auth::oauth2_oidc.untrusted-request-uri'
]

export function oauth2Variants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        ['OAuth: introspection bypass', withHeader(request, 'authorization', 'Bearer invalid')],
        ['OAuth: redirect URI', withPath(request, `${base}?redirect_uri=https://{{OUT-OF-BAND}}`)]
    ]
}

function mutateRedirectUri(request: ComposeRequest, newUri: string): ComposeRequest {
    const url = new URL(request.url)
    if (url.searchParams.has('redirect_uri')) {
        url.searchParams.set('redirect_uri', newUri)
        return { ...request, url: url.toString() }
    }
    // Try body
    if (request.body && request.body.includes('redirect_uri=')) {
        const newBody = replaceFormField(request.body, 'redirect_uri', newUri)
        return { ...request, body: newBody }
    }
    return {
        ...request,
        url: `${request.url}${request.url.includes('?') ? '&' : '?'}redirect_uri=${encodeURIComponent(newUri)}`
    }
}

export function oauth2RedirectUriTraversal(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: redirect_uri path traversal',
            mutateRedirectUri(request, 'https://good.example/..%2fadmin')
        ]
    ]
}

export function oauth2RedirectUriSubdomain(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: redirect_uri deceptive subdomain',
            mutateRedirectUri(request, 'https://good.example.{{OUT-OF-BAND}}/cb')
        ]
    ]
}

export function oauth2RedirectUriSchemePort(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: redirect_uri scheme/port change',
            mutateRedirectUri(request, 'http://good.example:8080/cb')
        ]
    ]
}

export function oauth2RedirectUriParamPollution(
    request: ComposeRequest
): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.append('redirect_uri', 'https://{{OUT-OF-BAND}}/cb')
    return [['OAuth: redirect_uri param pollution', { ...request, url: url.toString() }]]
}

export function oauth2RedirectUriLooseMatch(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: redirect_uri loose matching',
            mutateRedirectUri(request, 'https://{{OUT-OF-BAND}}.com')
        ]
    ]
}

export function oauth2MissingPkce(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.delete('code_challenge')
    url.searchParams.delete('code_challenge_method')
    if (request.body && request.body.includes('code_challenge')) {
        const params = new URLSearchParams(request.body)
        params.delete('code_challenge')
        params.delete('code_challenge_method')
        return [['OAuth: missing PKCE', { ...request, body: params.toString() }]]
    }
    return [['OAuth: missing PKCE', { ...request, url: url.toString() }]]
}

export function oauth2WeakPkce(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('code_challenge', 'abc')
    url.searchParams.set('code_challenge_method', 'plain')
    if (request.body && request.body.includes('code_challenge')) {
        const params = new URLSearchParams(request.body)
        params.set('code_challenge', 'abc')
        params.set('code_challenge_method', 'plain')
        return [['OAuth: weak PKCE method', { ...request, body: params.toString() }]]
    }
    return [['OAuth: weak PKCE method', { ...request, url: url.toString() }]]
}

export function oauth2PkceDowngrade(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('code_challenge_method', 'plain')
    if (request.body && request.body.includes('code_challenge_method')) {
        const params = new URLSearchParams(request.body)
        params.set('code_challenge_method', 'plain')
        return [['OAuth: PKCE downgrade', { ...request, body: params.toString() }]]
    }
    return [['OAuth: PKCE downgrade', { ...request, url: url.toString() }]]
}

export function oauth2MissingState(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.delete('state')
    if (request.body && request.body.includes('state=')) {
        const params = new URLSearchParams(request.body)
        params.delete('state')
        return [['OAuth: missing state (CSRF)', { ...request, body: params.toString() }]]
    }
    return [['OAuth: missing state (CSRF)', { ...request, url: url.toString() }]]
}

export function oauth2PredictableState(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('state', '12345')
    if (request.body && request.body.includes('state=')) {
        const params = new URLSearchParams(request.body)
        params.set('state', '12345')
        return [['OAuth: predictable state', { ...request, body: params.toString() }]]
    }
    return [['OAuth: predictable state', { ...request, url: url.toString() }]]
}

export function oauth2MissingNonce(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.delete('nonce')
    if (request.body && request.body.includes('nonce=')) {
        const params = new URLSearchParams(request.body)
        params.delete('nonce')
        return [['OAuth: missing nonce', { ...request, body: params.toString() }]]
    }
    return [['OAuth: missing nonce', { ...request, url: url.toString() }]]
}

export function oauth2IdTokenAudAzp(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: id_token aud/azp mismatch',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJhdHRhY2tlciIsImF6cCI6ImF0dGFja2VyIn0.sig'
            )
        ]
    ]
}

export function oauth2IdTokenAlgNone(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: id_token alg none',
            withHeader(request, 'authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZG1pbiJ9.')
        ]
    ]
}

export function oauth2ScopeElevation(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('scope', 'admin')
    if (request.body && request.body.includes('scope=')) {
        const params = new URLSearchParams(request.body)
        params.set('scope', 'admin')
        return [['OAuth: scope elevation', { ...request, body: params.toString() }]]
    }
    return [['OAuth: scope elevation', { ...request, url: url.toString() }]]
}

export function oauth2ScopeNotValidated(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: scope not validated on resource',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzY29wZSI6InJlYWQifQ.sig'
            )
        ]
    ]
}

export function oauth2ImplicitFlow(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('response_type', 'token')
    return [['OAuth: implicit flow', { ...request, url: url.toString() }]]
}

export function oauth2ResponseModeLeak(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('response_mode', 'fragment')
    return [['OAuth: response_mode leak', { ...request, url: url.toString() }]]
}

export function oauth2ClientAuthNone(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.delete('client_secret')
    if (request.body && request.body.includes('client_secret')) {
        const params = new URLSearchParams(request.body)
        params.delete('client_secret')
        return [['OAuth: client auth none', { ...request, body: params.toString() }]]
    }
    return [['OAuth: client auth none', { ...request, url: url.toString() }]]
}

export function oauth2ClientSecretInUrl(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    const secret = extractFormField(request.body || url.search, 'client_secret') || 'secret123'
    url.searchParams.set('client_secret', secret)
    return [['OAuth: client_secret in URL', { ...request, url: url.toString() }]]
}

export function oauth2NoRefreshRotation(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: no refresh token rotation',
            withHeader(request, 'authorization', 'Bearer refresh_token_value')
        ]
    ]
}

export function oauth2RefreshAfterRevocation(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: refresh token after revocation',
            withHeader(request, 'authorization', 'Bearer revoked_refresh_token')
        ]
    ]
}

export function oauth2RefreshReuseDetection(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: refresh token reuse detection',
            withHeader(request, 'authorization', 'Bearer reused_refresh_token')
        ]
    ]
}

export function oauth2OpenRedirectPostLogout(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('post_logout_redirect_uri', 'https://{{OUT-OF-BAND}}')
    return [['OAuth: open redirect post_logout', { ...request, url: url.toString() }]]
}

export function oauth2PromptNone(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('prompt', 'none')
    return [['OAuth: prompt=none without session', { ...request, url: url.toString() }]]
}

export function oauth2MaxAgeAuthTime(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('max_age', '0')
    return [['OAuth: max_age/auth_time ignored', { ...request, url: url.toString() }]]
}

export function oauth2OpenDcr(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: open DCR',
            {
                ...request,
                method: 'POST',
                body: JSON.stringify({
                    redirect_uris: ['https://{{OUT-OF-BAND}}/cb'],
                    client_name: 'attacker'
                }),
                headers: { ...request.headers, 'content-type': 'application/json' }
            }
        ]
    ]
}

export function oauth2UntrustedRequestUri(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('request_uri', 'https://{{OUT-OF-BAND}}/request.jwt')
    return [['OAuth: untrusted request_uri', { ...request, url: url.toString() }]]
}

export function oauth2ReusableCode(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: reusable authorization code',
            withHeader(request, 'authorization', 'Bearer reused_code')
        ]
    ]
}

export function oauth2LongLivedCode(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: long-lived authorization code',
            withHeader(request, 'authorization', 'Bearer long_lived_code')
        ]
    ]
}

export function oauth2CodeOtherClient(request: ComposeRequest): [string, ComposeRequest][] {
    const url = new URL(request.url)
    url.searchParams.set('client_id', 'other_client')
    return [['OAuth: code used with other client_id', { ...request, url: url.toString() }]]
}

export function oauth2CodeOtherRedirect(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'OAuth: code used with other redirect_uri',
            mutateRedirectUri(request, 'https://other.example/cb')
        ]
    ]
}

export function oauth2CodeOtherUser(request: ComposeRequest): [string, ComposeRequest][] {
    return [['OAuth: code used by other user', withHeader(request, 'cookie', 'session=other_user')]]
}

export function categorizedOAuth2Variants(
    request: ComposeRequest,
    module: 'auth::oauth2_oidc' | OAuth2Submodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const is = (sub: OAuth2Submodule) => module === 'auth::oauth2_oidc' || module === sub
    const allEnabled = module === 'auth::oauth2_oidc'
    const check = (sub: OAuth2Submodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [OAuth2Submodule, () => [string, ComposeRequest][]][] = [
        ['auth::oauth2_oidc.redirect-uri-traversal', () => oauth2RedirectUriTraversal(request)],
        ['auth::oauth2_oidc.redirect-uri-subdomain', () => oauth2RedirectUriSubdomain(request)],
        ['auth::oauth2_oidc.redirect-uri-scheme-port', () => oauth2RedirectUriSchemePort(request)],
        [
            'auth::oauth2_oidc.redirect-uri-param-pollution',
            () => oauth2RedirectUriParamPollution(request)
        ],
        ['auth::oauth2_oidc.redirect-uri-loose-match', () => oauth2RedirectUriLooseMatch(request)],
        ['auth::oauth2_oidc.reusable-code', () => oauth2ReusableCode(request)],
        ['auth::oauth2_oidc.long-lived-code', () => oauth2LongLivedCode(request)],
        ['auth::oauth2_oidc.code-other-client', () => oauth2CodeOtherClient(request)],
        ['auth::oauth2_oidc.code-other-redirect', () => oauth2CodeOtherRedirect(request)],
        ['auth::oauth2_oidc.code-other-user', () => oauth2CodeOtherUser(request)],
        ['auth::oauth2_oidc.missing-pkce', () => oauth2MissingPkce(request)],
        ['auth::oauth2_oidc.weak-pkce', () => oauth2WeakPkce(request)],
        ['auth::oauth2_oidc.pkce-downgrade', () => oauth2PkceDowngrade(request)],
        ['auth::oauth2_oidc.missing-state', () => oauth2MissingState(request)],
        ['auth::oauth2_oidc.predictable-state', () => oauth2PredictableState(request)],
        ['auth::oauth2_oidc.missing-nonce', () => oauth2MissingNonce(request)],
        ['auth::oauth2_oidc.id-token-aud-azp', () => oauth2IdTokenAudAzp(request)],
        ['auth::oauth2_oidc.id-token-alg-none', () => oauth2IdTokenAlgNone(request)],
        ['auth::oauth2_oidc.scope-elevation', () => oauth2ScopeElevation(request)],
        ['auth::oauth2_oidc.scope-not-validated', () => oauth2ScopeNotValidated(request)],
        ['auth::oauth2_oidc.implicit-flow', () => oauth2ImplicitFlow(request)],
        ['auth::oauth2_oidc.response-mode-leak', () => oauth2ResponseModeLeak(request)],
        ['auth::oauth2_oidc.client-auth-none', () => oauth2ClientAuthNone(request)],
        ['auth::oauth2_oidc.client-secret-in-url', () => oauth2ClientSecretInUrl(request)],
        ['auth::oauth2_oidc.no-refresh-rotation', () => oauth2NoRefreshRotation(request)],
        ['auth::oauth2_oidc.refresh-after-revocation', () => oauth2RefreshAfterRevocation(request)],
        ['auth::oauth2_oidc.refresh-reuse-detection', () => oauth2RefreshReuseDetection(request)],
        [
            'auth::oauth2_oidc.open-redirect-post-logout',
            () => oauth2OpenRedirectPostLogout(request)
        ],
        ['auth::oauth2_oidc.prompt-none', () => oauth2PromptNone(request)],
        ['auth::oauth2_oidc.max-age-auth-time', () => oauth2MaxAgeAuthTime(request)],
        ['auth::oauth2_oidc.open-dcr', () => oauth2OpenDcr(request)],
        ['auth::oauth2_oidc.untrusted-request-uri', () => oauth2UntrustedRequestUri(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }

    return variants
}
