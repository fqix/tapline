import { matchWildcard } from './model'

/** Whether a target token (domain or `*.domain`) covers a host. Extensions never match hosts. */
export function targetMatchesHost(host: string, token: string): boolean {
    const t = token.toLowerCase().replace(/^\*\./, '')
    if (!t || t.startsWith('.') || !t.includes('.')) return false
    const h = host.toLowerCase()
    if (t.includes('*')) return matchWildcard(t, h)
    return h === t || h.endsWith('.' + t)
}

export function isTargetHost(host: string, targets: readonly string[]): boolean {
    return targets.some((token) => targetMatchesHost(host, token))
}

/** Whether a captured request matches a configured host or file-extension target. */
export function isTargetRequest(
    host: string,
    requestPath: string,
    targets: readonly string[]
): boolean {
    if (!targets.length) return false
    const h = (host ?? '').toLowerCase()
    const path = (requestPath ?? '').toLowerCase().split(/[?#]/, 1)[0]
    return targets.some((value) => {
        const token = value.toLowerCase()
        if (token.startsWith('.')) return path.endsWith(token)
        const target = token.startsWith('*.') ? token.slice(2) : token
        if (target.includes('*')) return matchWildcard(target, h)
        if (!target.includes('.')) return path.endsWith('.' + target)
        return h === target || h.endsWith('.' + target)
    })
}
