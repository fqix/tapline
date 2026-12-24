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
