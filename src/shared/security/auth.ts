import type { ComposeRequest, Headers, Transaction } from '../model'

export type AuthModule =
    | 'auth::jwt'
    | 'auth::oauth2_oidc'
    | 'auth::saml'
    | 'auth::wsfed'
    | 'auth::cas'
    | 'auth::chain'
    | 'auth::common'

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

    if (jwtLike) modules.push('auth::jwt')
    if (bearer && !jwtLike) modules.push('auth::oauth2_oidc')
    if (
        !modules.includes('auth::oauth2_oidc') &&
        (/access_token|openid-configuration/i.test(body) ||
            /bearer/i.test(wwwAuth) ||
            /oauth/i.test(location))
    )
        modules.push('auth::oauth2_oidc')
    if (/SAMLRequest|SAMLResponse|urn:oasis:names:tc:SAML:2.0:/i.test(body))
        modules.push('auth::saml')
    if (/wa=|wresult|wsfed|WS-Federation/i.test(body) || /wsfed/i.test(url))
        modules.push('auth::wsfed')
    if (/[?&]ticket=/.test(url) || /cas/i.test(url)) modules.push('auth::cas')
    const signals = [bearer, basic, !!wwwAuth, /cookie/i.test(Object.keys(all).join(','))].filter(
        Boolean
    ).length
    if (signals >= 2) modules.push('auth::chain')
    modules.push('auth::common')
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
