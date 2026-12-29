import type { ComposeRequest, Headers, Transaction } from '../model'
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
    categorizedBypassVariants
} from './auth/bypass403'
import { categorizedJwtVariants } from './auth/jwt'
import { categorizedOAuth2Variants } from './auth/oauth2'
import { categorizedSamlVariants } from './auth/saml'
import { categorizedWsfedVariants } from './auth/wsfed'
import { categorizedCasVariants } from './auth/cas'
import { categorizedChainVariants } from './auth/chain'
import { categorizedCommonVariants } from './auth/common'
import { categorizedCookieVariants, type CookieSubmodule, COOKIE_SUBMODULES } from './auth/cookie'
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
