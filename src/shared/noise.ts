import { matchWildcard } from './model'

/** A named set of hosts and file extensions that usually add noise to the table. */
export interface NoiseGroup {
    id: string
    en: string
    zh: string
    tokens: string[]
}

export const NOISE_GROUPS: NoiseGroup[] = [
    {
        id: 'cdn',
        en: 'CDNs',
        zh: 'CDN',
        tokens: [
            '*.cloudfront.net',
            '*.akamaized.net',
            '*.akamaihd.net',
            '*.fastly.net',
            '*.jsdelivr.net',
            '*.unpkg.com',
            '*.cdnjs.cloudflare.com',
            '*.googleusercontent.com',
            '*.gstatic.com',
            '*.fbcdn.net',
            '*.twimg.com',
            '*.shopifycdn.com'
        ]
    },
    {
        id: 'analytics',
        en: 'Analytics',
        zh: '分析',
        tokens: [
            '*.google-analytics.com',
            '*.googletagmanager.com',
            '*.doubleclick.net',
            '*.segment.io',
            '*.segment.com',
            '*.mixpanel.com',
            '*.amplitude.com',
            '*.hotjar.com',
            '*.fullstory.com',
            '*.newrelic.com',
            '*.nr-data.net',
            '*.datadoghq.com',
            '*.sentry.io'
        ]
    },
    {
        id: 'fonts',
        en: 'Fonts',
        zh: '字体',
        tokens: ['*.fonts.googleapis.com', '*.fonts.gstatic.com', '*.typekit.net']
    },
    {
        id: 'media',
        en: 'Media',
        zh: '媒体',
        tokens: ['*.ytimg.com', '*.vimeo.com', '*.vimeocdn.com', '*.player.vimeo.com']
    },
    {
        id: 'widgets',
        en: 'Widgets',
        zh: '组件',
        tokens: [
            '*.intercom.io',
            '*.intercomcdn.com',
            '*.zendesk.com',
            '*.zdassets.com',
            '*.drift.com',
            '*.crisp.chat',
            '*.hs-scripts.com',
            '*.hubspot.com',
            '*.marketo.net'
        ]
    },
    {
        id: 'auth',
        en: 'Auth & payment',
        zh: '认证与支付',
        tokens: [
            '*.auth0.com',
            '*.okta.com',
            '*.recaptcha.net',
            '*.hcaptcha.com',
            '*.stripe.com',
            'js.stripe.com',
            '*.paypal.com'
        ]
    },
    {
        id: 'extensions',
        en: 'Extensions',
        zh: '扩展名',
        tokens: [
            '.png',
            '.jpg',
            '.jpeg',
            '.gif',
            '.svg',
            '.ico',
            '.webp',
            '.bmp',
            '.tiff',
            '.avif',
            '.woff',
            '.woff2',
            '.ttf',
            '.eot',
            '.otf',
            '.css',
            '.scss',
            '.less',
            '.map',
            '.mp4',
            '.mp3',
            '.webm',
            '.ogg',
            '.wav',
            '.avi',
            '.mov',
            '.flv',
            '.pdf',
            '.zip',
            '.gz',
            '.tar'
        ]
    }
]

export type NoiseFilters = Record<string, boolean>
export const noisePatternsPreferenceKey = (id: string) => `filter.${id}.patterns`
export const noiseTokenKey = (id: string, token: string) => `${id}:${token}`
export const isNoisePatternsPreferenceKey = (key: string) => key.endsWith('.patterns')

/** Every group starts enabled: the table hides common noise until a group is turned off. */
export const defaultNoiseFilters: NoiseFilters = Object.fromEntries(
    NOISE_GROUPS.flatMap((group) => [
        [group.id, true],
        ...group.tokens.map((token) => [noiseTokenKey(group.id, token), true])
    ])
)

export const noisePreferenceKey = (id: string) => `filter.${id}`

const matchesToken = (host: string, path: string, token: string) => {
    if (token.startsWith('.')) return path.endsWith(token)
    const wanted = token.toLowerCase()
    if (wanted.includes('*')) return matchWildcard(wanted, host)
    return host === wanted || host.endsWith('.' + wanted)
}

/** Whether a row belongs to an enabled noise group; hidden from the traffic table. */
export function isNoise(host: string, path: string, filters: NoiseFilters): boolean {
    const h = host.toLowerCase()
    const p = (path || '').toLowerCase().split(/[?#]/, 1)[0]
    return NOISE_GROUPS.some(
        (group) =>
            filters[group.id] !== false &&
            group.tokens.some(
                (token) =>
                    filters[noiseTokenKey(group.id, token)] !== false && matchesToken(h, p, token)
            )
    )
}
