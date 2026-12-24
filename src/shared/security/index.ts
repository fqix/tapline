import type { ComposeRequest, Transaction } from '../model'
import { detectAuthModules, type AuthModule } from './auth'
import {
    detectWaf,
    type WafSubmodule,
    WAF_SUBMODULES,
    wafVariants,
    categorizedWafVariants
} from './waf'
import {
    type Bypass403Submodule,
    BYPASS403_SUBMODULES,
    categorizedBypassVariants
} from './bypass403'
import { jwtVariants } from './auth/jwt'
import { oauth2Variants } from './auth/oauth2'
import { samlVariants } from './auth/saml'
import { wsfedVariants } from './auth/wsfed'
import { casVariants } from './auth/cas'
import { chainVariants } from './auth/chain'
import { bypassVariants, type BypassVariant, withoutHeader, withHeader, withPath } from '../bypass'

export type { AuthModule } from './auth'
export { detectAuthModules } from './auth'
export type { WafSubmodule, WafSignal } from './waf'
export type { Bypass403Submodule } from './bypass403'
export { WAF_SUBMODULES, BYPASS403_SUBMODULES }

export type SecurityModule = AuthModule | 'security::bypass403' | 'security::waf'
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
    if (module === 'auth::jwt') {
        push(
            'JWT: none algorithm',
            withHeader(
                request,
                'authorization',
                'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhZG1pbiJ9.'
            )
        )
        push('JWT: path traversal', withPath(request, `/${base.replace(/^\/+/, '')}/..%2fadmin`))
    } else if (module === 'auth::oauth2_oidc') {
        push('OAuth: introspection bypass', withHeader(request, 'authorization', 'Bearer invalid'))
        push('OAuth: redirect URI', withPath(request, `${base}?redirect_uri=https://evil.example`))
    } else if (module === 'auth::saml') {
        push('SAML: force consumer URL', withHeader(request, 'content-type', 'application/saml'))
        push(
            'SAML: replay request',
            withPath(request, `${base}?SAMLRequest=${encodeURIComponent(session)}`)
        )
    } else if (module === 'auth::wsfed') {
        push('WS-Fed: sign-in wa', withPath(request, `${base}?wa=wsignin1.0`))
        push('WS-Fed: wherereferrer', withHeader(request, 'referer', request.url))
    } else if (module === 'auth::cas') {
        push('CAS: service ticket', withPath(request, `${base}?ticket=ST-fake`))
        push('CAS: renew', withPath(request, `${base}?ticket=ST-fake&renew=true`))
    } else if (module === 'auth::chain') {
        push('Chain: drop secondary auth', withoutHeader(request, 'authorization'))
        push('Chain: clear cookies', withHeader(request, 'cookie', ''))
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
