import type {
    ComposeRequest,
    Headers,
    Transaction,
    TrafficFinding,
    FindingSeverity
} from '../model'
import { detectAuthModules, type AuthModule } from './auth'
import {
    detectWaf,
    type WafSubmodule,
    WAF_SUBMODULES,
    wafVariants,
    categorizedWafVariants
} from './auth/waf'
import {
    type Bypass403Submodule,
    BYPASS403_SUBMODULES,
    categorizedBypassVariants,
    detectBypass403Submodules
} from './auth/bypass403'
import { categorizedJwtVariants, detectJwtSubmodules } from './auth/jwt'
import { categorizedOAuth2Variants, detectOAuth2Submodules } from './auth/oauth2'
import { categorizedSamlVariants, detectSamlSubmodules } from './auth/saml'
import { categorizedWsfedVariants, detectWsfedSubmodules } from './auth/wsfed'
import { categorizedCasVariants, detectCasSubmodules } from './auth/cas'
import { categorizedChainVariants, detectChainSubmodules } from './auth/chain'
import { categorizedCommonVariants, detectCommonSubmodules } from './auth/common'
import {
    categorizedCookieVariants,
    type CookieSubmodule,
    COOKIE_SUBMODULES,
    detectCookieSubmodules
} from './auth/cookie'
export {
    detectJwtSubmodules,
    detectOAuth2Submodules,
    detectSamlSubmodules,
    detectWsfedSubmodules,
    detectCasSubmodules,
    detectChainSubmodules,
    detectCommonSubmodules,
    detectCookieSubmodules,
    detectBypass403Submodules
}
import { oauth2Variants } from './auth/oauth2'
import { samlVariants } from './auth/saml'
import { wsfedVariants } from './auth/wsfed'
import { casVariants } from './auth/cas'
import { chainVariants } from './auth/chain'
import { bypassVariants, type BypassVariant, withoutHeader, withHeader, withPath } from '../bypass'

export type { AuthModule } from './auth'
export { detectAuthModules } from './auth'
export type { WafSubmodule, WafSignal } from './auth/waf'
export type { Bypass403Submodule } from './auth/bypass403'
export { WAF_SUBMODULES, BYPASS403_SUBMODULES, COOKIE_SUBMODULES }

export type SecurityModule = AuthModule | 'security::bypass403' | 'security::waf' | 'cookie'
export type SecuritySubmodule = Bypass403Submodule | WafSubmodule

/** Severity for every security submodule, keyed by submodule id. */
export const SEVERITY_BY_SUBMODULE: Record<string, FindingSeverity> = {
    // cookie
    'cookie.base64-tamper': 'medium',
    'cookie.base64url-tamper': 'medium',
    'cookie.hex-tamper': 'medium',
    'cookie.url-encoded-tamper': 'medium',
    'cookie.json-tamper': 'high',
    'cookie.jwt-in-cookie': 'medium',
    'cookie.null-byte': 'medium',
    'cookie.truncation': 'medium',
    'cookie.quoted-string': 'low',
    'cookie.name-case': 'low',
    'cookie.signature-strip': 'high',
    'cookie.duplicate-name': 'medium',
    'cookie.prefix-confusion': 'medium',
    'cookie.httponly-strip': 'medium',
    'cookie.samesite-strip': 'medium',
    'cookie.domain-override': 'medium',
    'cookie.path-override': 'low',
    'cookie.php-serialized': 'critical',
    'cookie.java-serialized': 'critical',
    // jwt
    'jwt.alg-none': 'critical',
    'jwt.rs256-hs256': 'critical',
    'jwt.es256-ps256-hs256': 'critical',
    'jwt.jku-remote-jwks': 'high',
    'jwt.x5u-remote-cert': 'high',
    'jwt.kid-path-traversal': 'high',
    'jwt.kid-known-file': 'high',
    'jwt.stripped-signature': 'critical',
    'jwt.aud-not-validated': 'high',
    'jwt.iss-not-validated': 'medium',
    'jwt.exp-nbf-ignored': 'high',
    'jwt.no-exp': 'medium',
    'jwt.jti-replay': 'medium',
    'jwt.weak-secret': 'high',
    'jwt.token-in-query-cookie': 'medium',
    'jwt.typ-confusion': 'medium',
    'jwt.nested-jwt': 'low',
    // oauth2_oidc
    'oauth2_oidc.redirect-uri-traversal': 'high',
    'oauth2_oidc.redirect-uri-subdomain': 'high',
    'oauth2_oidc.redirect-uri-scheme-port': 'medium',
    'oauth2_oidc.redirect-uri-param-pollution': 'medium',
    'oauth2_oidc.redirect-uri-loose-match': 'high',
    'oauth2_oidc.reusable-code': 'high',
    'oauth2_oidc.long-lived-code': 'medium',
    'oauth2_oidc.code-other-client': 'high',
    'oauth2_oidc.code-other-redirect': 'high',
    'oauth2_oidc.code-other-user': 'critical',
    'oauth2_oidc.missing-pkce': 'high',
    'oauth2_oidc.weak-pkce': 'medium',
    'oauth2_oidc.pkce-downgrade': 'high',
    'oauth2_oidc.missing-state': 'medium',
    'oauth2_oidc.predictable-state': 'medium',
    'oauth2_oidc.missing-nonce': 'medium',
    'oauth2_oidc.id-token-aud-azp': 'high',
    'oauth2_oidc.id-token-alg-none': 'critical',
    'oauth2_oidc.scope-elevation': 'high',
    'oauth2_oidc.scope-not-validated': 'high',
    'oauth2_oidc.implicit-flow': 'medium',
    'oauth2_oidc.response-mode-leak': 'medium',
    'oauth2_oidc.client-auth-none': 'high',
    'oauth2_oidc.client-secret-in-url': 'medium',
    'oauth2_oidc.no-refresh-rotation': 'medium',
    'oauth2_oidc.refresh-after-revocation': 'high',
    'oauth2_oidc.refresh-reuse-detection': 'medium',
    'oauth2_oidc.open-redirect-post-logout': 'medium',
    'oauth2_oidc.prompt-none': 'info',
    'oauth2_oidc.max-age-auth-time': 'medium',
    'oauth2_oidc.open-dcr': 'medium',
    'oauth2_oidc.untrusted-request-uri': 'high',
    // saml
    'saml.unsigned-assertion': 'critical',
    'saml.xsw1': 'critical',
    'saml.xsw2': 'critical',
    'saml.xsw3-8': 'critical',
    'saml.comment-injection': 'high',
    'saml.namespace-confusion': 'high',
    'saml.signature-response-vs-assertion': 'high',
    'saml.notonorafter-ignored': 'high',
    'saml.replay': 'high',
    'saml.recipient-destination': 'high',
    'saml.inresponseto': 'medium',
    'saml.audience': 'high',
    'saml.issuer-allowlist': 'critical',
    'saml.xxe': 'critical',
    'saml.billion-laughs': 'high',
    'saml.authnrequest-redirect': 'high',
    'saml.relaystate-open-redirect': 'medium',
    'saml.weak-algorithm': 'high',
    'saml.attacker-keyinfo': 'critical',
    'saml.idp-sp-confusion': 'high',
    // wsfed
    'wsfed.wresult-tampering': 'critical',
    'wsfed.wctx-not-bound': 'medium',
    'wsfed.wreply-open-redirect': 'medium',
    'wsfed.wreply-traversal': 'high',
    'wsfed.unsigned-wrapped-assertion': 'critical',
    'wsfed.insecure-deserialization': 'critical',
    'wsfed.wctx-leaked-cookie': 'low',
    'wsfed.logout-csrf': 'medium',
    'wsfed.wtrealm-wreply-allowlist': 'high',
    'wsfed.wfresh-wauth-ignored': 'medium',
    // cas
    'cas.ticket-replay': 'high',
    'cas.long-lived-ticket': 'medium',
    'cas.login-csrf': 'medium',
    'cas.service-path-traversal': 'high',
    'cas.service-origin-change': 'high',
    'cas.pgturl-ssrf': 'high',
    'cas.ticket-path-traversal': 'medium',
    'cas.renew-ignored': 'medium',
    'cas.gateway-leaks-auth': 'medium',
    'cas.ticket-validation-no-tls': 'high',
    // chain
    'chain.aud-not-validated': 'high',
    'chain.id-token-as-access-token': 'high',
    'chain.saml-as-oidc-token': 'high',
    'chain.authnrequest-to-oidc': 'medium',
    'chain.cross-tenant': 'critical',
    'chain.role-escalation': 'critical',
    'chain.subject-confusion': 'high',
    'chain.logout-not-propagated': 'medium',
    'chain.insecure-sso-cookies': 'high',
    'chain.token-exchange-confusion': 'high',
    // common
    'common.non-constant-time-compare': 'medium',
    'common.case-insensitive-validation': 'medium',
    'common.duplicate-auth-headers': 'medium',
    'common.token-multiple-transports': 'low',
    'common.token-existence-enumeration': 'info',
    'common.cors-credentials': 'high',
    'common.cached-token-responses': 'medium',
    'common.tokens-in-logs-referer': 'medium',
    // waf
    'security::waf.padding': 'info',
    'security::waf.headers': 'low',
    'security::waf.content-type': 'low',
    'security::waf.transfer-encoding': 'medium',
    'security::waf.encoding': 'medium',
    'security::waf.protocol': 'medium',
    // bypass403
    'security::bypass403.path': 'high',
    'security::bypass403.method': 'high',
    'security::bypass403.header': 'medium',
    'security::bypass403.ip': 'medium',
    'security::bypass403.host': 'medium',
    'security::bypass403.encoding': 'low',
    'security::bypass403.case': 'low',
    'security::bypass403.original': 'medium'
}

/** Module-level severities for modules that are not submodule-keyed. */
const MODULE_SEVERITY: Record<SecurityModule, FindingSeverity> = {
    jwt: 'info',
    oauth2_oidc: 'info',
    saml: 'info',
    wsfed: 'info',
    cas: 'info',
    chain: 'info',
    common: 'info',
    'security::bypass403': 'high',
    'security::waf': 'medium',
    cookie: 'info'
}

export function submoduleSeverity(module: string): FindingSeverity {
    return SEVERITY_BY_SUBMODULE[module] ?? MODULE_SEVERITY[module as SecurityModule] ?? 'info'
}

export function detectSecurityFindings(t: Transaction): TrafficFinding[] {
    const findings: TrafficFinding[] = []
    const addFinding = (sub: string) => {
        findings.push({ severity: submoduleSeverity(sub), title: sub })
    }
    for (const m of detectSecurityModules(t)) {
        switch (m) {
            case 'jwt':
                for (const sub of detectJwtSubmodules(t)) addFinding(sub)
                break
            case 'oauth2_oidc':
                for (const sub of detectOAuth2Submodules(t)) addFinding(sub)
                break
            case 'saml':
                for (const sub of detectSamlSubmodules(t)) addFinding(sub)
                break
            case 'wsfed':
                for (const sub of detectWsfedSubmodules(t)) addFinding(sub)
                break
            case 'cas':
                for (const sub of detectCasSubmodules(t)) addFinding(sub)
                break
            case 'chain':
                for (const sub of detectChainSubmodules(t)) addFinding(sub)
                break
            case 'common':
                for (const sub of detectCommonSubmodules(t)) addFinding(sub)
                break
            case 'cookie':
                for (const sub of detectCookieSubmodules(t)) addFinding(sub)
                break
            case 'security::bypass403':
                for (const sub of detectBypass403Submodules(t)) addFinding(sub)
                break
            default:
                // waf and any module without a sub-detector: module-level finding
                addFinding(m)
        }
    }
    return findings
}

/** All security modules that apply to one captured transaction. */
/** Whether the transaction carries cookies in either direction (case-insensitive). */
function hasCookie(headers: Headers, name: string): boolean {
    return Object.keys(headers ?? {}).some((key) => key.toLowerCase() === name)
}

export function detectSecurityModules(t: Transaction): SecurityModule[] {
    const modules: SecurityModule[] = []
    for (const m of detectAuthModules(t)) modules.push(m)
    if (t.status === 401 || t.status === 403) modules.push('security::bypass403')
    for (const w of detectWaf(t)) modules.push('security::waf')
    if (hasCookie(t.requestHeaders, 'cookie') || hasCookie(t.responseHeaders, 'set-cookie'))
        modules.push('cookie')
    return modules
}

/** One fuzz probe per supported security module; `common` is always present. */
export function securityVariants(
    request: ComposeRequest,
    module: SecurityModule | SecuritySubmodule,
    enabledTests?: Set<string>
): BypassVariant[] {
    const variants: BypassVariant[] = []
    const push = (label: string, req: ComposeRequest) => variants.push({ label, request: req })

    const enabled = enabledTests ?? new Set([...BYPASS403_SUBMODULES, ...WAF_SUBMODULES])

    /** Cross-cutting probes that apply to every authenticated request. */
    const shared: [string, ComposeRequest][] = [
        ['Strip Authorization', withoutHeader(request, 'authorization')],
        ['X-Forwarded-For spoof', withHeader(request, 'x-forwarded-for', '127.0.0.1')],
        ['X-Original-URL override', withHeader(request, 'x-original-url', request.url)],
        ['Method swap', { ...request, method: request.method === 'GET' ? 'POST' : 'GET' }]
    ]
    for (const [label, req] of shared) push(label, req)

    const base = new URL(request.url).pathname
    const session = `session=${encodeURIComponent(request.url)}`
    if (module === 'jwt' || module.startsWith('jwt.')) {
        for (const [label, req] of categorizedJwtVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'oauth2_oidc' || module.startsWith('oauth2_oidc.')) {
        for (const [label, req] of categorizedOAuth2Variants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'saml' || module.startsWith('saml.')) {
        for (const [label, req] of categorizedSamlVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'wsfed' || module.startsWith('wsfed.')) {
        for (const [label, req] of categorizedWsfedVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'cas' || module.startsWith('cas.')) {
        for (const [label, req] of categorizedCasVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'chain' || module.startsWith('chain.')) {
        for (const [label, req] of categorizedChainVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'common' || module.startsWith('common.')) {
        for (const [label, req] of categorizedCommonVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'cookie' || module.startsWith('cookie.')) {
        for (const [label, req] of categorizedCookieVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'security::bypass403' || module.startsWith('security::bypass403.')) {
        for (const variant of categorizedBypassVariants(
            request,
            module as 'security::bypass403' | Bypass403Submodule,
            enabled
        ))
            push(variant.label, variant.request)
    } else if (module === 'security::waf' || module.startsWith('security::waf.')) {
        for (const [label, req] of categorizedWafVariants(
            request,
            module as 'security::waf' | WafSubmodule,
            enabled
        ))
            push(label, req)
    }
    // common and unknown modules: only the shared cross-cutting probes above.
    return variants
}

export { wafVariants }
export type { BypassVariant }
