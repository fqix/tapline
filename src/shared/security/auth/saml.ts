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

export function categorizedSamlVariants(
    request: ComposeRequest,
    module: 'auth::saml' | SamlSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const add = (label: string, next: ComposeRequest) => variants.push([label, next])
    const allEnabled = module === 'auth::saml'
    const is = (sub: SamlSubmodule) => module === 'auth::saml' || module === sub
    const check = (sub: any) => allEnabled || enabledTests.has(sub)
    const base = new URL(request.url).pathname

    const subs = [
        [
            'auth::saml.unsigned-assertion',
            'SAML: unsigned assertion',
            withHeader(request, 'content-type', 'application/saml')
        ],
        ['auth::saml.xsw1', 'SAML: XSW1', withHeader(request, 'content-type', 'application/saml')],
        ['auth::saml.xxe', 'SAML: XXE', withHeader(request, 'content-type', 'application/xml')]
    ] as const
    for (const [sub, label, req] of subs) {
        if (is(sub as SamlSubmodule) && check(sub)) add(label, req)
    }
    if (is('auth::saml.relaystate-open-redirect') && check('auth::saml.relaystate-open-redirect'))
        add(
            'SAML: RelayState open redirect',
            withPath(request, `${base}?RelayState=https://evil.example`)
        )

    return variants
}
