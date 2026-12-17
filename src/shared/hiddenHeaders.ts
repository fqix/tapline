/** Default noisy headers hidden from the request/response and fuzzer views when enabled. */
export const DEFAULT_HIDDEN_HEADERS = [
    'User-Agent',
    'Accept-Encoding',
    'Connection',
    'Cache-Control',
    'Accept-Language',
    'DNT',
    'Upgrade-Insecure-Requests',
    'Sec-Fetch-*',
    'Sec-Ch-Ua-*'
]

/** Header-name token (no `*`; wildcard syntax is only the `Prefix-*` suffix). */
const EXACT_PATTERN = /^[A-Za-z0-9!#$%&'+\-.^_`|~]+$/
const PREFIX_PATTERN = /^[A-Za-z0-9!#$%&'+\-.^_`|~]+-\*$/

export function isValidHiddenHeaderPattern(pattern: string): boolean {
    return EXACT_PATTERN.test(pattern) || PREFIX_PATTERN.test(pattern)
}

/**
 * Parse a comma-separated list into trimmed, valid, case-insensitively deduplicated entries.
 * Invalid entries are dropped.
 */
export function parseHiddenHeaders(text: string): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const raw of text.split(',')) {
        const entry = raw.trim()
        if (!entry || !isValidHiddenHeaderPattern(entry)) continue
        const key = entry.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        result.push(entry)
    }
    return result
}

/** Canonical comma-separated form stored in preferences and shown in Settings. */
export function normalizeHiddenHeaders(text: string): string {
    return parseHiddenHeaders(text).join(', ')
}

/** Case-insensitive match: `Prefix-*` matches by prefix; otherwise exact equality. */
export function headerMatches(name: string, pattern: string): boolean {
    if (!isValidHiddenHeaderPattern(pattern)) return false
    const nameLower = name.toLowerCase()
    const patternLower = pattern.toLowerCase()
    if (patternLower.endsWith('-*')) return nameLower.startsWith(patternLower.slice(0, -1))
    return nameLower === patternLower
}

/** Whether a header name is hidden by any pattern in the list. */
export function isHeaderHidden(name: string, patterns: string[]): boolean {
    return patterns.some((pattern) => headerMatches(name, pattern))
}

/** Count how many headers would be hidden by the patterns. */
export function countHidden(headers: Record<string, string>, patterns: string[]): number {
    return Object.keys(headers).filter((name) => isHeaderHidden(name, patterns)).length
}

/** Return a copy of headers with hidden ones removed. Pure: never touches capture/storage. */
export function hideHeaders(
    headers: Record<string, string>,
    enabled: boolean,
    patterns: string[]
): Record<string, string> {
    if (!enabled || patterns.length === 0) return headers
    const out: Record<string, string> = {}
    for (const [name, value] of Object.entries(headers)) {
        if (!isHeaderHidden(name, patterns)) out[name] = value
    }
    return out
}
