import type { ComposeRequest, Transaction } from '../model'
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
import { categorizedCookieVariants } from './auth/cookie'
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
export { WAF_SUBMODULES, BYPASS403_SUBMODULES }

export type SecurityModule = AuthModule | 'security::bypass403' | 'security::waf' | 'auth::cookie'
export type SecuritySubmodule = Bypass403Submodule | WafSubmodule

/** All security modules that apply to one captured transaction. */
export function detectSecurityModules(t: Transaction): SecurityModule[] {
    const modules: SecurityModule[] = []
    for (const m of detectAuthModules(t)) modules.push(m)
    if (t.status === 401 || t.status === 403) modules.push('security::bypass403')
    for (const w of detectWaf(t)) modules.push('security::waf')
    return modules
}

/** One fuzz probe per supported security module; `auth::common` is always present. */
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
    if (module === 'auth::jwt' || module.startsWith('auth::jwt.')) {
        for (const [label, req] of categorizedJwtVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::oauth2_oidc' || module.startsWith('auth::oauth2_oidc.')) {
        for (const [label, req] of categorizedOAuth2Variants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::saml' || module.startsWith('auth::saml.')) {
        for (const [label, req] of categorizedSamlVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::wsfed' || module.startsWith('auth::wsfed.')) {
        for (const [label, req] of categorizedWsfedVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::cas' || module.startsWith('auth::cas.')) {
        for (const [label, req] of categorizedCasVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::chain' || module.startsWith('auth::chain.')) {
        for (const [label, req] of categorizedChainVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::common' || module.startsWith('auth::common.')) {
        for (const [label, req] of categorizedCommonVariants(request, module as any, enabled))
            push(label, req)
    } else if (module === 'auth::cookie' || module.startsWith('auth::cookie.')) {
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
    // auth::common and unknown modules: only the shared cross-cutting probes above.
    return variants
}

export { wafVariants }
export type { BypassVariant }
