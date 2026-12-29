import type { ComposeRequest, Headers, Transaction } from '../model'

export type AuthModule = 'jwt' | 'oauth2_oidc' | 'saml' | 'wsfed' | 'cas' | 'chain' | 'common'

export * from './auth/jwt'
export * from './auth/oauth2'
export * from './auth/saml'
export * from './auth/wsfed'
export * from './auth/cas'
export * from './auth/chain'
export * from './auth/common'

const header = (headers: Headers, name: string): string | undefined =>
    Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]

const allHeaders = (t: Transaction): Headers => ({
    ...(t.requestHeaders ?? {}),
    ...(t.responseHeaders ?? {})
})

const jwtRe = /eyJ[\w-]+\.[\w-]+\.[\w-]*/
const contains = (re: RegExp, ...values: (string | undefined)[]) =>
    values.some((value) => value !== undefined && re.test(value))

/** Detect which authentication modules apply to a captured transaction. */
export function detectAuthModules(t: Transaction): AuthModule[] {
    const modules: AuthModule[] = []
    const all = { ...(t.requestHeaders ?? {}), ...(t.responseHeaders ?? {}) }
    const authz = header(all, 'authorization') ?? ''
    const wwwAuth = header(all, 'www-authenticate') ?? ''
    const cookie = header(all, 'cookie') ?? header(all, 'set-cookie') ?? ''
    const location = header(all, 'location') ?? ''
    const body = `${t.requestBody ?? ''}\n${t.responseBody ?? ''}`
    const url = t.url?.toLowerCase() ?? ''

    const jwtLike = contains(jwtRe, authz, cookie)
    const bearer = /^bearer\s/i.test(authz)
    const basic = /^basic\s/i.test(authz)

    if (jwtLike) modules.push('jwt')
    if (bearer && !jwtLike) modules.push('oauth2_oidc')
    if (
        !modules.includes('oauth2_oidc') &&
        (/access_token|openid-configuration/i.test(body) ||
            /bearer/i.test(wwwAuth) ||
            /oauth/i.test(location))
    )
        modules.push('oauth2_oidc')
    if (/SAMLRequest|SAMLResponse|urn:oasis:names:tc:SAML:2.0:/i.test(body)) modules.push('saml')
    if (/wa=|wresult|wsfed|WS-Federation/i.test(body) || /wsfed/i.test(url)) modules.push('wsfed')
    if (/[?&]ticket=/.test(url) || /cas/i.test(url)) modules.push('cas')
    const signals = [bearer, basic, !!wwwAuth, /cookie/i.test(Object.keys(all).join(','))].filter(
        Boolean
    ).length
    if (signals >= 2) modules.push('chain')
    modules.push('common')
    return modules
}

export * from './auth/jwt'
export * from './auth/oauth2'
export * from './auth/saml'
export * from './auth/wsfed'
export * from './auth/cas'
export * from './auth/chain'
export * from './auth/common'
export * from './auth/cookie'
