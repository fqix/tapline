import { expect, it } from 'vitest'
import {
    detectAuthModules,
    detectCasSubmodules,
    detectChainSubmodules,
    detectCommonSubmodules,
    detectCookieSubmodules,
    detectJwtSubmodules,
    detectOAuth2Submodules,
    detectSamlSubmodules,
    detectSecurityFindings,
    detectSecurityModules,
    detectWsfedSubmodules,
    securityVariants,
    submoduleSeverity,
    type SecuritySubmodule
} from '../../shared/security'
import { WAF_SUBMODULES } from '../../shared/security/auth/waf'
import {
    BYPASS403_SUBMODULES,
    detectBypass403Submodules
} from '../../shared/security/auth/bypass403'
import type { Transaction } from '../../shared/model'
import type { ComposeRequest } from '../../shared/model'

const tx = (over: Partial<Transaction>): Transaction => ({
    id: 't1',
    sequence: 1,
    timestamp: 1,
    method: 'GET',
    url: 'https://example.test/api',
    host: 'example.test',
    path: '/api',
    scheme: 'https',
    client: '127.0.0.1',
    state: 'completed',
    requestHeaders: {},
    responseHeaders: {},
    requestBody: '',
    responseBody: '',
    requestBinary: false,
    responseBinary: false,
    requestBytes: 0,
    responseBytes: 0,
    truncated: false,
    duration: 0,
    tls: true,
    frames: [],
    ...over
})

it('detects JWT via bearer token', () => {
    const t = tx({
        requestHeaders: {
            authorization: 'Bearer eyJ0ZXN0In0.e30.sig'
        }
    })
    expect(detectAuthModules(t)).toContain('jwt')
})

it('detects SAML via SAMLRequest in body', () => {
    const t = tx({
        responseBody: '<samlp:SAMLRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" />'
    })
    expect(detectAuthModules(t)).toContain('saml')
})

it('detects OAuth2 via access_token in body', () => {
    const t = tx({ responseBody: '{"access_token":"abc","token_type":"Bearer"}' })
    expect(detectAuthModules(t)).toContain('oauth2_oidc')
})

it('detects CAS via ticket param', () => {
    const t = tx({ url: 'https://example.test/login?ticket=ST-123' })
    expect(detectAuthModules(t)).toContain('cas')
})

it('always includes common', () => {
    const t = tx({})
    expect(detectAuthModules(t)).toContain('common')
})

it('detects cookie via request Cookie header', () => {
    const t = tx({ requestHeaders: { cookie: 'session=abc' } })
    expect(detectSecurityModules(t)).toContain('cookie')
})

it('detects cookie via response Set-Cookie header', () => {
    const t = tx({ responseHeaders: { 'set-cookie': 'session=abc' } })
    expect(detectSecurityModules(t)).toContain('cookie')
})

it('detects cookie regardless of header case', () => {
    const t = tx({
        requestHeaders: { Cookie: 'session=abc' },
        responseHeaders: { 'Set-Cookie': 'a=b' }
    })
    expect(detectSecurityModules(t)).toContain('cookie')
})

it('does not detect cookie without cookie headers', () => {
    const t = tx({ requestHeaders: { 'content-type': 'application/json' } })
    expect(detectSecurityModules(t)).not.toContain('cookie')
})

it('securityVariants returns common probes for common', () => {
    const request: ComposeRequest = {
        url: 'https://example.test/api',
        method: 'GET',
        headers: { Authorization: 'Bearer tok' },
        body: ''
    }
    const variants = securityVariants(request, 'common')
    expect(variants.length).toBeGreaterThan(0)
    for (const v of variants) {
        expect(() => new URL(v.request.url)).not.toThrow()
    }
})

it('securityTestJwt includes JWT probes', () => {
    const request: ComposeRequest = {
        url: 'https://example.test/api',
        method: 'GET',
        headers: {},
        body: ''
    }
    const variants = securityVariants(request, 'jwt')
    expect(variants.map((v) => v.label)).toContain('JWT: none algorithm')
})

it('submoduleSeverity maps cookie submodules', () => {
    expect(submoduleSeverity('cookie.php-serialized')).toBe('critical')
    expect(submoduleSeverity('cookie.json-tamper')).toBe('high')
    expect(submoduleSeverity('cookie.base64-tamper')).toBe('medium')
    expect(submoduleSeverity('cookie.quoted-string')).toBe('low')
})

it('submoduleSeverity maps jwt submodules', () => {
    expect(submoduleSeverity('jwt.alg-none')).toBe('critical')
    expect(submoduleSeverity('jwt.jku-remote-jwks')).toBe('high')
    expect(submoduleSeverity('jwt.nested-jwt')).toBe('low')
})

it('submoduleSeverity maps oauth2_oidc submodules', () => {
    expect(submoduleSeverity('oauth2_oidc.code-other-user')).toBe('critical')
    expect(submoduleSeverity('oauth2_oidc.redirect-uri-traversal')).toBe('high')
    expect(submoduleSeverity('oauth2_oidc.prompt-none')).toBe('info')
})

it('submoduleSeverity maps saml submodules', () => {
    expect(submoduleSeverity('saml.xxe')).toBe('critical')
    expect(submoduleSeverity('saml.inresponseto')).toBe('medium')
})

it('submoduleSeverity maps wsfed, cas, chain, common, waf, bypass403', () => {
    expect(submoduleSeverity('wsfed.wresult-tampering')).toBe('critical')
    expect(submoduleSeverity('cas.ticket-replay')).toBe('high')
    expect(submoduleSeverity('chain.cross-tenant')).toBe('critical')
    expect(submoduleSeverity('common.cors-credentials')).toBe('high')
    expect(submoduleSeverity('common.token-existence-enumeration')).toBe('info')
    expect(submoduleSeverity('security::waf.encoding')).toBe('medium')
    expect(submoduleSeverity('security::bypass403.path')).toBe('high')
    expect(submoduleSeverity('security::bypass403.case')).toBe('low')
})

it('submoduleSeverity defaults unknown modules to info', () => {
    expect(submoduleSeverity('no-such-module')).toBe('info')
    expect(submoduleSeverity('jwt')).toBe('info')
    expect(submoduleSeverity('security::waf')).toBe('medium')
    expect(submoduleSeverity('security::bypass403')).toBe('high')
})

it('detectSecurityFindings attaches granular findings per detected submodule', () => {
    const noneToken = 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhZG1pbiJ9.'
    const t = tx({
        requestHeaders: { authorization: noneToken, cookie: 'session=abc' },
        responseHeaders: { 'set-cookie': 'a=b' }
    })
    const findings = detectSecurityFindings(t)
    expect(findings.length).toBeGreaterThan(0)
    for (const f of findings) {
        expect(['critical', 'high', 'medium', 'low', 'info']).toContain(f.severity)
        expect(typeof f.title).toBe('string')
    }
    const jwtAlgNone = findings.find((f) => f.title === 'jwt.alg-none')
    expect(jwtAlgNone?.severity).toBe('critical')
    const jwtNoExp = findings.find((f) => f.title === 'jwt.no-exp')
    expect(jwtNoExp?.severity).toBe('medium')
    const cookieFindings = findings.filter((f) => f.title.startsWith('cookie.'))
    expect(cookieFindings.length).toBeGreaterThan(0)
})

it('detectJwtSubmodules detects alg none and missing exp', () => {
    const token = 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhZG1pbiJ9.'
    const t = tx({ requestHeaders: { authorization: token } })
    const subs = detectJwtSubmodules(t)
    expect(subs).toContain('jwt.alg-none')
    expect(subs).toContain('jwt.no-exp')
})

it('detectJwtSubmodules returns empty without a token', () => {
    const t = tx({ requestHeaders: {} })
    expect(detectJwtSubmodules(t)).toEqual([])
})

it('detectOAuth2Submodules detects missing state and pkce', () => {
    const t = tx({ url: 'https://example.test/cb?code=abc' })
    const subs = detectOAuth2Submodules(t)
    expect(subs).toContain('oauth2_oidc.missing-state')
    expect(subs).toContain('oauth2_oidc.missing-pkce')
})

it('detectSamlSubmodules detects unsigned assertion', () => {
    const t = tx({
        responseBody: '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" />'
    })
    const subs = detectSamlSubmodules(t)
    expect(subs).toContain('saml.unsigned-assertion')
})

it('detectSamlSubmodules returns empty without SAML', () => {
    const t = tx({ responseBody: 'hello world' })
    expect(detectSamlSubmodules(t)).toEqual([])
})

it('detectWsfedSubmodules detects unsigned wrapped assertion', () => {
    const t = tx({ responseBody: '<wresult>some assertion</wresult>' })
    const subs = detectWsfedSubmodules(t)
    expect(subs).toContain('wsfed.unsigned-wrapped-assertion')
})

it('detectCasSubmodules detects ticket validation without TLS', () => {
    const t = tx({ url: 'http://example.test/cas?ticket=ST-123', scheme: 'http' })
    const subs = detectCasSubmodules(t)
    expect(subs).toContain('cas.ticket-validation-no-tls')
})

it('detectChainSubmodules detects insecure cookies over http', () => {
    const t = tx({
        url: 'http://example.test/sso',
        scheme: 'http',
        requestHeaders: { cookie: 'session=abc' }
    })
    const subs = detectChainSubmodules(t)
    expect(subs).toContain('chain.insecure-sso-cookies')
})

it('detectCommonSubmodules detects cors with credentials', () => {
    const t = tx({
        requestHeaders: {
            'access-control-allow-origin': '*',
            'access-control-allow-credentials': 'true'
        }
    })
    const subs = detectCommonSubmodules(t)
    expect(subs).toContain('common.cors-credentials')
})

it('detectCookieSubmodules detects httponly strip and php serialized', () => {
    const t = tx({
        responseHeaders: { 'set-cookie': 'session=abc' },
        requestBody: 'O:8:"stdClass":1:{s:3:"foo";s:3:"bar";}'
    })
    const subs = detectCookieSubmodules(t)
    expect(subs).toContain('cookie.httponly-strip')
    expect(subs).toContain('cookie.php-serialized')
})

it('detectCookieSubmodules returns empty without cookies', () => {
    const t = tx({ requestHeaders: {}, responseHeaders: {} })
    expect(detectCookieSubmodules(t)).toEqual([])
})

it('detectBypass403Submodules detects path traversal on 403', () => {
    const t = tx({ status: 403, url: 'https://example.test/..%2fadmin' })
    const subs = detectBypass403Submodules(t)
    expect(subs).toContain('security::bypass403.path')
})

it('detectBypass403Submodules returns empty without 401/403', () => {
    const t = tx({ status: 200, url: 'https://example.test/..%2fadmin' })
    expect(detectBypass403Submodules(t)).toEqual([])
})

it('every SecuritySubmodule has a severity entry', () => {
    const all: SecuritySubmodule[] = [...WAF_SUBMODULES, ...BYPASS403_SUBMODULES]
    for (const sub of all) {
        expect(['critical', 'high', 'medium', 'low', 'info']).toContain(submoduleSeverity(sub))
    }
})
