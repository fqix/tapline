import { expect, it } from 'vitest'
import { detectAuthModules, securityVariants } from '../../shared/security'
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
            authorization: 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhZG1pbiJ9.'
        }
    })
    expect(detectAuthModules(t)).toContain('auth::jwt')
})

it('detects SAML via SAMLRequest in body', () => {
    const t = tx({
        responseBody: '<samlp:SAMLRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" />'
    })
    expect(detectAuthModules(t)).toContain('auth::saml')
})

it('detects OAuth2 via access_token in body', () => {
    const t = tx({ responseBody: '{"access_token":"abc","token_type":"Bearer"}' })
    expect(detectAuthModules(t)).toContain('auth::oauth2_oidc')
})

it('detects CAS via ticket param', () => {
    const t = tx({ url: 'https://example.test/login?ticket=ST-123' })
    expect(detectAuthModules(t)).toContain('auth::cas')
})

it('always includes auth::common', () => {
    const t = tx({})
    expect(detectAuthModules(t)).toContain('auth::common')
})

it('securityVariants returns common probes for auth::common', () => {
    const request: ComposeRequest = {
        url: 'https://example.test/api',
        method: 'GET',
        headers: { Authorization: 'Bearer tok' },
        body: ''
    }
    const variants = securityVariants(request, 'auth::common')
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
    const variants = securityVariants(request, 'auth::jwt')
    expect(variants.map((v) => v.label)).toContain('JWT: none algorithm')
})
