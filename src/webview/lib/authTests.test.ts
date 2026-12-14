import { describe, expect, it } from 'vitest'
import { applicableTests, applicableByModule, authTests, detectAuthMechanisms } from './authTests'
import { AUTH_TEST_IDS } from '../../shared/preferences'
import type { ComposeDraft } from '../types/messages'

const draft = (patch: Partial<ComposeDraft> = {}): ComposeDraft => ({
    method: 'GET',
    url: 'https://shop.test/api',
    headers: '',
    body: '',
    ...patch
})

const byId = (id: string) => {
    const t = authTests.find((x) => x.id === id)
    if (!t) throw new Error(`no auth test ${id}`)
    return t
}
const b64u = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jwt = (h: object, p: object, sig = 'c2ln') =>
    `${b64u(JSON.stringify(h))}.${b64u(JSON.stringify(p))}.${sig}`
const decodeJwt = (text: string) => {
    const tok = text.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/)?.[0] ?? ''
    const [h, p, sig] = tok.split('.')
    const dec = (s: string) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/')))
    return { tok, h: dec(h), p: dec(p), sig }
}
const HS = jwt(
    { alg: 'HS256', typ: 'JWT' },
    { sub: 'user', aud: 'api', iss: 'https://idp.test', exp: 9999999999, jti: 'j1' }
)
const jwtDraft = (tok: string) => draft({ headers: `Authorization: Bearer ${tok}` })
const param = (url: string, name: string) => new URL(url).searchParams.get(name)

const SAML_BODY =
    '<samlp:Response Destination="https://app.test/acs">' +
    '<saml:Assertion><saml:Issuer>https://idp.test</saml:Issuer>' +
    '<ds:Signature><ds:SignedInfo>' +
    '<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>' +
    '</ds:SignedInfo><ds:KeyInfo><ds:X509Certificate>QUJD</ds:X509Certificate></ds:KeyInfo></ds:Signature>' +
    '<saml:Subject><saml:NameID>user@corp.com</saml:NameID></saml:Subject>' +
    '<saml:Conditions NotOnOrAfter="2030-01-01T00:00:00Z"/>' +
    '<saml:AudienceRestriction><saml:Audience>https://app.test/sp</saml:Audience></saml:AudienceRestriction>' +
    '</saml:Assertion></samlp:Response>'

describe('auth tests catalog', () => {
    it('has unique ids', () => {
        const ids = authTests.map((t) => t.id)
        expect(new Set(ids).size).toBe(ids.length)
    })

    it('returns jwt tests only when a jwt is present', () => {
        const withJwt = applicableTests(
            draft({ headers: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig' })
        )
        expect(withJwt.some((t) => t.module === 'auth::jwt')).toBe(true)
        const without = applicableTests(draft())
        expect(without.some((t) => t.module === 'auth::jwt')).toBe(false)
    })

    it('returns oauth tests when oauth params present', () => {
        const d = draft({
            url: 'https://idp.test/authorize?client_id=x&redirect_uri=https://app.test/cb&response_type=code'
        })
        const tests = applicableTests(d)
        expect(tests.some((t) => t.module === 'auth::oauth2_oidc')).toBe(true)
    })

    it('returns saml tests when saml present', () => {
        const d = draft({ body: '<SAMLResponse>foo</SAMLResponse>' })
        expect(applicableTests(d).some((t) => t.module === 'auth::saml')).toBe(true)
    })

    it('always includes common tests', () => {
        expect(applicableTests(draft()).some((t) => t.module === 'auth::common')).toBe(true)
    })

    it('groups by module', () => {
        const d = draft({
            headers: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig'
        })
        const grouped = applicableByModule(d)
        expect(Object.keys(grouped)).toContain('auth::jwt')
        expect(grouped['auth::jwt'].length).toBeGreaterThan(0)
    })

    it('shared default ids match the catalog, in order', () => {
        expect(AUTH_TEST_IDS).toEqual(authTests.map((t) => t.id))
    })

    it('filters out disabled tests when an enabled set is given', () => {
        const d = jwtDraft(HS)
        expect(applicableTests(d, [])).toEqual([])
        expect(applicableTests(d, ['auth::jwt.1.1']).map((t) => t.id)).toEqual(['auth::jwt.1.1'])
        expect(applicableByModule(d, ['auth::jwt.1.1'])['auth::jwt'].map((t) => t.id)).toEqual([
            'auth::jwt.1.1'
        ])
        expect(applicableByModule(d, [])).toEqual({})
    })

    it('catalogs every submodule of modules 1-7', () => {
        expect(authTests).toHaveLength(107)
        const counts: Record<string, number> = {}
        for (const t of authTests) counts[t.module] = (counts[t.module] ?? 0) + 1
        expect(counts).toEqual({
            'auth::jwt': 17,
            'auth::oauth2_oidc': 32,
            'auth::saml': 20,
            'auth::wsfed': 10,
            'auth::cas': 10,
            'auth::chain': 10,
            'auth::common': 8
        })
        const expected = (m: string, n: number) =>
            Array.from({ length: n }, (_, i) => `${m}.${i + 1}`)
        expect(authTests.filter((t) => t.module === 'auth::jwt').map((t) => t.id)).toEqual(
            expected('auth::jwt.1', 17)
        )
        expect(authTests.filter((t) => t.module === 'auth::oauth2_oidc').map((t) => t.id)).toEqual(
            expected('auth::oauth2_oidc.2', 32)
        )
        for (const [m, n] of [
            ['auth::saml.3', 20],
            ['auth::wsfed.4', 10],
            ['auth::cas.5', 10],
            ['auth::chain.6', 10],
            ['auth::common.7', 8]
        ] as const)
            expect(authTests.map((t) => t.id)).toContain(`${m}.${n}`)
        expect(authTests.every((t) => t.title.length > 0)).toBe(true)
    })

    it('rewrites jwt probes', () => {
        const none = decodeJwt(byId('auth::jwt.1.1').apply(jwtDraft(HS)).headers)
        expect(none.h.alg).toBe('none')
        expect(none.tok.endsWith('.')).toBe(true)

        const rs = jwtDraft(jwt({ alg: 'RS256', typ: 'JWT' }, { sub: 'u' }))
        expect(byId('auth::jwt.1.2').applies(rs)).toBe(true)
        expect(byId('auth::jwt.1.2').applies(jwtDraft(HS))).toBe(false)
        expect(decodeJwt(byId('auth::jwt.1.2').apply(rs).headers).h.alg).toBe('HS256')

        expect(decodeJwt(byId('auth::jwt.1.4').apply(jwtDraft(HS)).headers).h.jku).toBe(
            'https://attacker.example/jwks.json'
        )
        const stripped = byId('auth::jwt.1.8').apply(jwtDraft(HS))
        const s = decodeJwt(stripped.headers)
        expect(s.p.role).toBe('admin')
        expect(s.p.is_admin).toBe(true)
        expect(s.tok.endsWith('.')).toBe(true)

        const expired = decodeJwt(byId('auth::jwt.1.11').apply(jwtDraft(HS)).headers)
        expect(expired.p.exp).toBeLessThan(Date.now() / 1000)
        expect(expired.p.nbf).toBeGreaterThan(Date.now() / 1000)
        expect(decodeJwt(byId('auth::jwt.1.12').apply(jwtDraft(HS)).headers).p.exp).toBeUndefined()
        expect(byId('auth::jwt.1.13').applies(jwtDraft(HS))).toBe(true)
        expect(byId('auth::jwt.1.13').applies(jwtDraft(jwt({ alg: 'HS256' }, { sub: 'u' })))).toBe(
            false
        )

        expect(param(byId('auth::jwt.1.15').apply(jwtDraft(HS)).url, 'access_token')).toBe(HS)
        expect(decodeJwt(byId('auth::jwt.1.16').apply(jwtDraft(HS)).headers).h.typ).toBe('at+jwt')

        const nested = decodeJwt(byId('auth::jwt.1.17').apply(jwtDraft(HS)).headers)
        expect(decodeJwt(nested.p.nested_token).h.alg).toBe('HS256')
    })

    it('rewrites oauth probes', () => {
        const auth = draft({
            method: 'GET',
            url:
                'https://idp.test/authorize?client_id=x&redirect_uri=https://app.test/callback' +
                '&response_type=code&state=abc&nonce=n1&code_challenge=xyz&code_challenge_method=S256'
        })
        expect(param(byId('auth::oauth2_oidc.2.1').apply(auth).url, 'redirect_uri')).toContain(
            '/../attacker'
        )
        const polluted = new URL(byId('auth::oauth2_oidc.2.4').apply(auth).url).searchParams.getAll(
            'redirect_uri'
        )
        expect(polluted).toHaveLength(2)
        expect(polluted[1]).toContain('attacker.example')
        expect(param(byId('auth::oauth2_oidc.2.11').apply(auth).url, 'code_challenge')).toBeNull()
        expect(param(byId('auth::oauth2_oidc.2.14').apply(auth).url, 'state')).toBeNull()
        expect(param(byId('auth::oauth2_oidc.2.21').apply(auth).url, 'response_type')).toBe('token')

        const tokenReq = draft({
            method: 'POST',
            url: 'https://idp.test/token',
            body: 'grant_type=authorization_code&code=abc&client_id=x&code_verifier=v&client_secret=s3cr3t&redirect_uri=https://app.test/callback'
        })
        expect(byId('auth::oauth2_oidc.2.13').apply(tokenReq).body).not.toContain('code_verifier=')
        expect(byId('auth::oauth2_oidc.2.9').apply(tokenReq).body).toContain('other-callback')
        const withSecretInUrl = byId('auth::oauth2_oidc.2.24').apply(tokenReq)
        expect(param(withSecretInUrl.url, 'client_secret')).toBe('s3cr3t')
        expect(withSecretInUrl.body).not.toContain('client_secret=')
    })

    it('rewrites saml probes', () => {
        const d = draft({ method: 'POST', body: SAML_BODY })
        expect(byId('auth::saml.3.1').apply(d).body).not.toContain('Signature')
        const xsw = byId('auth::saml.3.2').apply(d).body
        expect(xsw).toContain('admin@corp.com')
        expect(xsw).toContain('Extensions')
        expect(xsw).toContain('Signature')
        expect(byId('auth::saml.3.5').apply(d).body).toContain('user<!---->@corp.com')
        expect(byId('auth::saml.3.8').apply(d).body).toContain('NotOnOrAfter="2000-01-01')
        expect(byId('auth::saml.3.12').apply(d).body).toContain('attacker.example/sp')
        expect(byId('auth::saml.3.14').apply(d).body).toContain('<!ENTITY xxe SYSTEM')
        expect(byId('auth::saml.3.15').apply(d).body).toContain('<!ENTITY lol4')
        const weak = byId('auth::saml.3.18').apply(d).body
        expect(weak).toContain('rsa-sha1')
        expect(weak).not.toContain('rsa-sha256')
        expect(byId('auth::saml.3.19').apply(d).body).toContain('QVRUQUNLRVI=')
    })

    it('rewrites wsfed, cas, chain and common probes', () => {
        const fed = draft({
            url: 'https://app.test/cb?wreply=https://app.test/home&wctx=xyz&wa=wsignin1.0'
        })
        expect(param(byId('auth::wsfed.4.3').apply(fed).url, 'wreply')).toBe(
            'https://attacker.example/'
        )
        expect(param(byId('auth::wsfed.4.8').apply(fed).url, 'wa')).toBe('wsignout1.0')

        const cas = draft({ url: 'https://cas.test/login?service=https://app.test/cb&ticket=ST-1' })
        expect(param(byId('auth::cas.5.6').apply(cas).url, 'pgtUrl')).toBe(
            'https://attacker.example/pgt'
        )
        expect(param(byId('auth::cas.5.9').apply(cas).url, 'gateway')).toBe('true')
        expect(byId('auth::cas.5.10').apply(cas).url.startsWith('http://')).toBe(true)

        const exchange = draft({
            method: 'POST',
            url: 'https://idp.test/token',
            body: 'grant_type=urn:ietf:params:oauth:grant-type:token-exchange&subject_token=abc'
        })
        expect(byId('auth::chain.6.10').apply(exchange).body).toContain(
            'subject_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Asaml2'
        )

        const dup = byId('auth::common.7.3').apply(jwtDraft(HS))
        expect(dup.headers.match(/^Authorization:/gim)).toHaveLength(2)
        expect(byId('auth::common.7.2').apply(jwtDraft(HS)).headers).toContain(
            'Authorization: bearer'
        )
    })

    it('no probe throws on kitchen-sink drafts', () => {
        const everything = draft({
            method: 'POST',
            headers: `Authorization: Bearer ${HS}\nCookie: session=x`,
            url:
                'https://idp.test/authorize?client_id=x&redirect_uri=https://app.test/callback' +
                `&wresult=${encodeURIComponent(b64u(SAML_BODY))}&wctx=ctx&wreply=https://app.test/home` +
                '&service=https://app.test/cb&ticket=ST-1&state=s&code_challenge=c&nonce=n',
            body: SAML_BODY
        })
        const form = draft({
            method: 'POST',
            url: 'https://idp.test/token',
            headers: 'Authorization: Basic eDp5\nCookie: session=x',
            body: 'grant_type=refresh_token&code=abc&refresh_token=r1&subject_token=t&client_secret=s&scope=openid'
        })
        for (const t of authTests) {
            expect(() => t.apply(everything), t.id).not.toThrow()
            expect(() => t.apply(form), t.id).not.toThrow()
            expect(() => t.applies(everything), t.id).not.toThrow()
        }
    })
})

describe('detectAuthMechanisms', () => {
    it('returns only the common module for a plain request', () => {
        expect(detectAuthMechanisms(draft())).toEqual(['auth::common'])
    })

    it('detects jwt from a bearer token header', () => {
        expect(detectAuthMechanisms(jwtDraft(HS))).toEqual(['auth::jwt', 'auth::common'])
    })

    it('detects oauth2_oidc from url parameters', () => {
        const d = draft({
            url: 'https://idp.test/authorize?client_id=x&state=s',
            headers: ''
        })
        expect(detectAuthMechanisms(d)).toContain('auth::oauth2_oidc')
        expect(detectAuthMechanisms(d)).toContain('auth::common')
    })

    it('adds auth::chain when two mechanisms match', () => {
        const d = draft({
            url: 'https://idp.test/cas/?ticket=ST-1&service=https://idp.test/cb',
            headers: `Authorization: Bearer ${HS}`
        })
        expect(detectAuthMechanisms(d)).toEqual([
            'auth::jwt',
            'auth::cas',
            'auth::chain',
            'auth::common'
        ])
    })
})
