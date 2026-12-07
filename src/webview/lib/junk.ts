/** Random junk data for WAF bypass padding, inspired by nowafpls. */

const CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const PARAMS = [
    'id',
    'user',
    'session',
    'token',
    'auth',
    'data',
    'cache',
    'filter',
    'search',
    'query',
    'page',
    'sort',
    'limit',
    'offset',
    'ref',
    'source',
    'type',
    'state',
    'view',
    'locale',
    'redirect',
    'callback',
    'client',
    'request',
    'debug',
    'theme',
    'format',
    'action',
    'nonce'
]

function rand(max: number) {
    return Math.floor(Math.random() * max)
}

function randomString(length: number, charset = CHARSET) {
    let out = ''
    for (let i = 0; i < length; i++) out += charset[rand(charset.length)]
    return out
}

export function randomParamName() {
    return `${PARAMS[rand(PARAMS.length)]}_${randomString(rand(5) + 4).toLowerCase()}`
}

/** Varied junk content that avoids trivially compressible repetition. */
export function junkContent(bytes: number) {
    const size = Math.max(0, Math.floor(bytes))
    const chunks: string[] = []
    let left = size
    const charsets = [
        CHARSET,
        '0123456789abcdef',
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
    ]
    while (left > 0) {
        const n = Math.min(rand(25) + 8, left)
        chunks.push(randomString(n, charsets[rand(charsets.length)]))
        left -= n
    }
    return chunks.join('')
}

export type JunkKind = 'urlencoded' | 'json' | 'xml' | 'multipart' | 'text'

export function detectJunkKind(contentType: string): JunkKind {
    const type = contentType.toLowerCase()
    if (type.includes('x-www-form-urlencoded')) return 'urlencoded'
    if (type.includes('json')) return 'json'
    if (type.includes('xml') || type.includes('html')) return 'xml'
    if (type.includes('multipart/form-data')) return 'multipart'
    return 'text'
}

/** Build a junk fragment sized to roughly `bytes`, shaped for `kind`. */
export function junkFragment(kind: JunkKind, bytes: number): string {
    const name = randomParamName()
    const overhead =
        kind === 'json'
            ? name.length + 6
            : kind === 'xml'
              ? 7
              : kind === 'multipart'
                ? name.length + 80
                : name.length + 2
    const content = junkContent(Math.max(1, bytes - overhead))
    if (kind === 'json') return `"${name}":"${content}",`
    if (kind === 'xml') return `<!--${content}-->`
    if (kind === 'multipart')
        return `--${name}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${content}\r\n`
    if (kind === 'urlencoded') return `${name}=${encodeURIComponent(content)}&`
    return content
}
