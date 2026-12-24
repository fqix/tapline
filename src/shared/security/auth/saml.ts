import type { ComposeRequest } from '../../model'
import { withHeader, withPath } from '../../bypass'

export type SamlSubmodule =
    | 'auth::saml.unsigned-assertion'
    | 'auth::saml.xsw1'
    | 'auth::saml.xsw2'
    | 'auth::saml.xsw3-8'
    | 'auth::saml.comment-injection'
    | 'auth::saml.namespace-confusion'
    | 'auth::saml.signature-response-vs-assertion'
    | 'auth::saml.notonorafter-ignored'
    | 'auth::saml.replay'
    | 'auth::saml.recipient-destination'
    | 'auth::saml.inresponseto'
    | 'auth::saml.audience'
    | 'auth::saml.issuer-allowlist'
    | 'auth::saml.xxe'
    | 'auth::saml.billion-laughs'
    | 'auth::saml.authnrequest-redirect'
    | 'auth::saml.relaystate-open-redirect'
    | 'auth::saml.weak-algorithm'
    | 'auth::saml.attacker-keyinfo'
    | 'auth::saml.idp-sp-confusion'

export const SAML_SUBMODULES: SamlSubmodule[] = [
    'auth::saml.unsigned-assertion',
    'auth::saml.xsw1',
    'auth::saml.xsw2',
    'auth::saml.xsw3-8',
    'auth::saml.comment-injection',
    'auth::saml.namespace-confusion',
    'auth::saml.signature-response-vs-assertion',
    'auth::saml.notonorafter-ignored',
    'auth::saml.replay',
    'auth::saml.recipient-destination',
    'auth::saml.inresponseto',
    'auth::saml.audience',
    'auth::saml.issuer-allowlist',
    'auth::saml.xxe',
    'auth::saml.billion-laughs',
    'auth::saml.authnrequest-redirect',
    'auth::saml.relaystate-open-redirect',
    'auth::saml.weak-algorithm',
    'auth::saml.attacker-keyinfo',
    'auth::saml.idp-sp-confusion'
]

export function samlVariants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    const session = `session=${encodeURIComponent(request.url)}`
    return [
        ['SAML: force consumer URL', withHeader(request, 'content-type', 'application/saml')],
        [
            'SAML: replay request',
            withPath(request, `${base}?SAMLRequest=${encodeURIComponent(session)}`)
        ]
    ]
}
