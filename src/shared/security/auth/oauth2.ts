import type { ComposeRequest } from '../../model'
import { withHeader, withPath } from '../../bypass'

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
        ['OAuth: redirect URI', withPath(request, `${base}?redirect_uri=https://evil.example`)]
    ]
}

export function categorizedOAuth2Variants(
    request: ComposeRequest,
    module: 'auth::oauth2_oidc' | OAuth2Submodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::oauth2_oidc'
    const is = (sub: OAuth2Submodule) => module === 'auth::oauth2_oidc' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)
    const base = new URL(request.url).pathname

    if (
        is('auth::oauth2_oidc.redirect-uri-traversal') &&
        check('auth::oauth2_oidc.redirect-uri-traversal')
    )
        add(
            'OAuth: redirect_uri path traversal',
            withPath(request, `${base}?redirect_uri=https://evil.example/..%2fadmin`)
        )
    if (
        is('auth::oauth2_oidc.redirect-uri-subdomain') &&
        check('auth::oauth2_oidc.redirect-uri-subdomain')
    )
        add(
            'OAuth: redirect_uri deceptive subdomain',
            withPath(request, `${base}?redirect_uri=https://evil.example.attacker.com`)
        )
    if (
        is('auth::oauth2_oidc.redirect-uri-scheme-port') &&
        check('auth::oauth2_oidc.redirect-uri-scheme-port')
    )
        add(
            'OAuth: redirect_uri scheme/port change',
            withPath(request, `${base}?redirect_uri=http://example.com:8080`)
        )
    if (
        is('auth::oauth2_oidc.redirect-uri-param-pollution') &&
        check('auth::oauth2_oidc.redirect-uri-param-pollution')
    )
        add(
            'OAuth: redirect_uri param pollution',
            withPath(
                request,
                `${base}?redirect_uri=https://example.com&redirect_uri=https://evil.example`
            )
        )
    if (
        is('auth::oauth2_oidc.redirect-uri-loose-match') &&
        check('auth::oauth2_oidc.redirect-uri-loose-match')
    )
        add(
            'OAuth: redirect_uri loose matching',
            withPath(request, `${base}?redirect_uri=https://evil.example.com`)
        )
    if (is('auth::oauth2_oidc.missing-pkce') && check('auth::oauth2_oidc.missing-pkce'))
        add('OAuth: missing PKCE', {
            ...request,
            url: `${request.url}?response_type=code&client_id=test`
        })
    if (is('auth::oauth2_oidc.weak-pkce') && check('auth::oauth2_oidc.weak-pkce'))
        add('OAuth: weak PKCE method', {
            ...request,
            url: `${request.url}?code_challenge=abc&code_challenge_method=plain`
        })
    if (is('auth::oauth2_oidc.pkce-downgrade') && check('auth::oauth2_oidc.pkce-downgrade'))
        add('OAuth: PKCE downgrade', {
            ...request,
            url: `${request.url}?code_challenge=abc&code_challenge_method=S256`
        })
    if (is('auth::oauth2_oidc.missing-state') && check('auth::oauth2_oidc.missing-state'))
        add('OAuth: missing state (CSRF)', {
            ...request,
            url: `${request.url}?response_type=code&client_id=test`
        })
    if (is('auth::oauth2_oidc.predictable-state') && check('auth::oauth2_oidc.predictable-state'))
        add('OAuth: predictable state', { ...request, url: `${request.url}?state=12345` })
    if (is('auth::oauth2_oidc.missing-nonce') && check('auth::oauth2_oidc.missing-nonce'))
        add(
            'OAuth: missing nonce',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.sig'
            )
        )
    if (is('auth::oauth2_oidc.id-token-alg-none') && check('auth::oauth2_oidc.id-token-alg-none'))
        add(
            'OAuth: id_token alg none',
            withHeader(request, 'authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZG1pbiJ9.')
        )
    if (is('auth::oauth2_oidc.scope-elevation') && check('auth::oauth2_oidc.scope-elevation'))
        add('OAuth: scope elevation', { ...request, url: `${request.url}?scope=admin` })
    if (is('auth::oauth2_oidc.implicit-flow') && check('auth::oauth2_oidc.implicit-flow'))
        add('OAuth: implicit flow', { ...request, url: `${request.url}?response_type=token` })
    if (is('auth::oauth2_oidc.client-auth-none') && check('auth::oauth2_oidc.client-auth-none'))
        add('OAuth: client auth none', { ...request, url: `${request.url}?client_id=test` })
    if (
        is('auth::oauth2_oidc.client-secret-in-url') &&
        check('auth::oauth2_oidc.client-secret-in-url')
    )
        add('OAuth: client_secret in URL', {
            ...request,
            url: `${request.url}?client_secret=secret`
        })
    if (is('auth::oauth2_oidc.open-dcr') && check('auth::oauth2_oidc.open-dcr'))
        add('OAuth: open DCR', { ...request, method: 'POST', url: `${request.url}/register` })
    if (
        is('auth::oauth2_oidc.untrusted-request-uri') &&
        check('auth::oauth2_oidc.untrusted-request-uri')
    )
        add('OAuth: untrusted request_uri', {
            ...request,
            url: `${request.url}?request_uri=https://evil.example/req`
        })

    return variants
}
