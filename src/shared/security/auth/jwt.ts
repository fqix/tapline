import type { ComposeRequest } from '../../model'
import { withoutHeader, withHeader, withPath } from '../../bypass'

export type JwtSubmodule =
    | 'auth::jwt.alg-none'
    | 'auth::jwt.rs256-hs256'
    | 'auth::jwt.es256-ps256-hs256'
    | 'auth::jwt.jku-remote-jwks'
    | 'auth::jwt.x5u-remote-cert'
    | 'auth::jwt.kid-path-traversal'
    | 'auth::jwt.kid-known-file'
    | 'auth::jwt.stripped-signature'
    | 'auth::jwt.aud-not-validated'
    | 'auth::jwt.iss-not-validated'
    | 'auth::jwt.exp-nbf-ignored'
    | 'auth::jwt.no-exp'
    | 'auth::jwt.jti-replay'
    | 'auth::jwt.weak-secret'
    | 'auth::jwt.token-in-query-cookie'
    | 'auth::jwt.typ-confusion'
    | 'auth::jwt.nested-jwt'

export const JWT_SUBMODULES: JwtSubmodule[] = [
    'auth::jwt.alg-none',
    'auth::jwt.rs256-hs256',
    'auth::jwt.es256-ps256-hs256',
    'auth::jwt.jku-remote-jwks',
    'auth::jwt.x5u-remote-cert',
    'auth::jwt.kid-path-traversal',
    'auth::jwt.kid-known-file',
    'auth::jwt.stripped-signature',
    'auth::jwt.aud-not-validated',
    'auth::jwt.iss-not-validated',
    'auth::jwt.exp-nbf-ignored',
    'auth::jwt.no-exp',
    'auth::jwt.jti-replay',
    'auth::jwt.weak-secret',
    'auth::jwt.token-in-query-cookie',
    'auth::jwt.typ-confusion',
    'auth::jwt.nested-jwt'
]

export function jwtVariants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'JWT: none algorithm',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhZG1pbiJ9.'
            )
        ],
        ['JWT: path traversal', withPath(request, `/${base.replace(/^\/+/, '')}/..%2fadmin`)]
    ]
}
