import type { ComposeRequest, Transaction } from '../../model'
import { withHeader, withPath } from '../../bypass'

export type WsfedSubmodule =
    | 'wsfed.wresult-tampering'
    | 'wsfed.wctx-not-bound'
    | 'wsfed.wreply-open-redirect'
    | 'wsfed.wreply-traversal'
    | 'wsfed.unsigned-wrapped-assertion'
    | 'wsfed.insecure-deserialization'
    | 'wsfed.wctx-leaked-cookie'
    | 'wsfed.logout-csrf'
    | 'wsfed.wtrealm-wreply-allowlist'
    | 'wsfed.wfresh-wauth-ignored'

export const WSFED_SUBMODULES: WsfedSubmodule[] = [
    'wsfed.wresult-tampering',
    'wsfed.wctx-not-bound',
    'wsfed.wreply-open-redirect',
    'wsfed.wreply-traversal',
    'wsfed.unsigned-wrapped-assertion',
    'wsfed.insecure-deserialization',
    'wsfed.wctx-leaked-cookie',
    'wsfed.logout-csrf',
    'wsfed.wtrealm-wreply-allowlist',
    'wsfed.wfresh-wauth-ignored'
]

const WRESULT_XML =
    '<trust:RequestSecurityTokenResponse xmlns:trust="http://docs.oasis-open.org/ws-sx/ws-trust/200512"><trust:RequestedSecurityToken><saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a1"><saml:Subject><saml:NameID>admin</saml:NameID></saml:Subject></saml:Assertion></trust:RequestedSecurityToken></trust:RequestSecurityTokenResponse>'

function mutateWresult(request: ComposeRequest, mutate: (xml: string) => string): ComposeRequest {
    let xml = WRESULT_XML
    if (request.body) {
        const m = request.body.match(/wresult=([^&]+)/)
        if (m) {
            try {
                xml = atob(decodeURIComponent(m[1]))
            } catch {
                /* use default */
            }
        }
    }
    const mutated = mutate(xml)
    const newBody = `wa=wsignin1.0&wresult=${encodeURIComponent(btoa(mutated))}`
    return {
        ...request,
        method: 'POST',
        body: newBody,
        headers: { ...request.headers, 'content-type': 'application/x-www-form-urlencoded' }
    }
}

export function wsfedVariants(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        ['WS-Fed: sign-in wa', withPath(request, `${base}?wa=wsignin1.0`)],
        ['WS-Fed: wherereferrer', withHeader(request, 'referer', request.url)]
    ]
}

export function wsfedWresultTampering(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'WS-Fed: wresult tampering',
            mutateWresult(request, (xml) => xml.replace('admin', 'attacker'))
        ]
    ]
}

export function wsfedWctxNotBound(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        ['WS-Fed: wctx not bound', withPath(request, `${base}?wa=wsignin1.0&wctx=attacker_ctx`)]
    ]
}

export function wsfedWreplyOpenRedirect(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'WS-Fed: wreply open redirect',
            withPath(request, `${base}?wa=wsignin1.0&wreply=https://{{OUT-OF-BAND}}`)
        ]
    ]
}

export function wsfedWreplyTraversal(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'WS-Fed: wreply traversal',
            withPath(request, `${base}?wa=wsignin1.0&wreply=https://example.com/../admin`)
        ]
    ]
}

export function wsfedUnsignedWrappedAssertion(request: ComposeRequest): [string, ComposeRequest][] {
    return [['WS-Fed: unsigned/wrapped assertion', mutateWresult(request, (xml) => xml)]]
}

export function wsfedInsecureDeserialization(request: ComposeRequest): [string, ComposeRequest][] {
    return [['WS-Fed: insecure deserialization', mutateWresult(request, (xml) => xml)]]
}

export function wsfedWctxLeakedCookie(request: ComposeRequest): [string, ComposeRequest][] {
    return [
        [
            'WS-Fed: wctx leaked in cookie',
            { ...request, headers: { ...request.headers, cookie: 'wctx=attacker_ctx' } }
        ]
    ]
}

export function wsfedLogoutCsrf(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [['WS-Fed: logout CSRF', withPath(request, `${base}?wa=wsignout1.0`)]]
}

export function wsfedWtrealmWreplyAllowlist(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'WS-Fed: wtrealm/wreply not allowlisted',
            withPath(
                request,
                `${base}?wa=wsignin1.0&wtrealm=https://{{OUT-OF-BAND}}&wreply=https://{{OUT-OF-BAND}}`
            )
        ]
    ]
}

export function wsfedWfreshWauthIgnored(request: ComposeRequest): [string, ComposeRequest][] {
    const base = new URL(request.url).pathname
    return [
        [
            'WS-Fed: wfresh/wauth ignored',
            withPath(
                request,
                `${base}?wa=wsignin1.0&wfresh=0&wauth=urn:oasis:names:tc:SAML:1.0:am:password`
            )
        ]
    ]
}

export function categorizedWsfedVariants(
    request: ComposeRequest,
    module: 'wsfed' | WsfedSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const variants: [string, ComposeRequest][] = []
    const is = (sub: WsfedSubmodule) => module === 'wsfed' || module === sub
    const allEnabled = module === 'wsfed'
    const check = (sub: WsfedSubmodule) => allEnabled || enabledTests.has(sub)

    const dispatch: [WsfedSubmodule, () => [string, ComposeRequest][]][] = [
        ['wsfed.wresult-tampering', () => wsfedWresultTampering(request)],
        ['wsfed.wctx-not-bound', () => wsfedWctxNotBound(request)],
        ['wsfed.wreply-open-redirect', () => wsfedWreplyOpenRedirect(request)],
        ['wsfed.wreply-traversal', () => wsfedWreplyTraversal(request)],
        ['wsfed.unsigned-wrapped-assertion', () => wsfedUnsignedWrappedAssertion(request)],
        ['wsfed.insecure-deserialization', () => wsfedInsecureDeserialization(request)],
        ['wsfed.wctx-leaked-cookie', () => wsfedWctxLeakedCookie(request)],
        ['wsfed.logout-csrf', () => wsfedLogoutCsrf(request)],
        ['wsfed.wtrealm-wreply-allowlist', () => wsfedWtrealmWreplyAllowlist(request)],
        ['wsfed.wfresh-wauth-ignored', () => wsfedWfreshWauthIgnored(request)]
    ]

    for (const [sub, fn] of dispatch) {
        if (is(sub) && check(sub)) {
            for (const v of fn()) variants.push(v)
        }
    }
    return variants
}

/** Detect which WS-Federation submodules apply to a captured transaction. */
export function detectWsfedSubmodules(t: Transaction): string[] {
    const subs: string[] = []
    const all = { ...(t.requestHeaders ?? {}), ...(t.responseHeaders ?? {}) }
    const body = `${t.requestBody ?? ''}\n${t.responseBody ?? ''}`
    const url = t.url?.toLowerCase() ?? ''
    const cookie = String(all['cookie'] ?? all['Cookie'] ?? '')

    const hasWsfed = /wa=|wresult|wsfed|WS-Federation/i.test(body) || /wsfed/i.test(url)
    if (!hasWsfed) return subs

    if (/wresult/i.test(body) && !/ds:Signature|<Signature/i.test(body))
        subs.push('wsfed.unsigned-wrapped-assertion')
    if (/wresult/i.test(body) && /<EncryptedData|base64/i.test(body))
        subs.push('wsfed.insecure-deserialization')
    if (/wreply=/i.test(url) || /wreply=/.test(body)) subs.push('wsfed.wreply-open-redirect')
    if (/wreply=.*\.\./i.test(url) || /wreply=.*attacker/i.test(url))
        subs.push('wsfed.wreply-traversal')
    if (/wresult/i.test(body) && /wctx/i.test(body) === false) subs.push('wsfed.wresult-tampering')
    if (/wctx/i.test(body) && /wresult/i.test(body) === false) subs.push('wsfed.wctx-not-bound')
    if (/wctx/i.test(cookie)) subs.push('wsfed.wctx-leaked-cookie')
    if (/logout/i.test(url) || /logout/i.test(body)) subs.push('wsfed.logout-csrf')
    if (/wtrealm=|wreply=/i.test(url)) subs.push('wsfed.wtrealm-wreply-allowlist')
    if (/wfresh|wauth/i.test(body) === false) subs.push('wsfed.wfresh-wauth-ignored')
    return subs
}
