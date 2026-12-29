import { expect, it } from 'vitest'
import { detectAuthModules, detectSecurityModules, securityVariants } from '../../shared/security'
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
