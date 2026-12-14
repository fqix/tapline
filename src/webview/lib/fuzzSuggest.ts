import { FUZZ_MARKER, hasFuzzMarkerText } from '../../shared/model'
import type { ComposeDraft } from '../types/messages'

/** Where one wordlist entry can go; lower score means a better match for the list name. */
export interface FuzzSuggestion {
    label: string
    score: number
    apply(draft: ComposeDraft): ComposeDraft
}

export type WordlistKind = 'user' | 'password' | 'email' | 'token' | 'path' | 'id' | 'generic'

/** Guesses what a wordlist contains from its file name, e.g. passwords.txt. */
export function fuzzWordlistKind(file: string): WordlistKind {
    const name = file.split(/[\\/]/).pop() ?? file
    if (/pass(word)?|pwd|secret/i.test(name)) return 'password'
    if (/e-?mail/i.test(name)) return 'email'
    if (/user|login|account/i.test(name)) return 'user'
    if (/token|jwt|bearer|api[-_]?key|session|cookie|auth/i.test(name)) return 'token'
    if (/dir(ectory)?|path|file|folder|endpoint|route|url|uri/i.test(name)) return 'path'
    if (/(^|[^a-z])id([^a-z]|$)|uid|numeric|number|integers?/i.test(name)) return 'id'
    return 'generic'
}

/** Field and header names that fit each kind; the first entry also names the location. */
const synonyms: Record<Exclude<WordlistKind, 'generic' | 'path'>, RegExp> = {
    password: /pass|pwd|secret/i,
    email: /mail/i,
    user: /user|login|account|name|mail|pass/i,
    token: /token|jwt|key|auth|session|cookie|api[-_]?key/i,
    id: /(^|_)id$/i
}

const headerLines = (text: string) => text.split('\n')
const headerName = (line: string) => line.slice(0, line.indexOf(':')).trim()
const headerValue = (line: string) => line.slice(line.indexOf(':') + 1).trim()
const contentType = (draft: ComposeDraft) => {
    const line = headerLines(draft.headers).find((l) => /^content-type\s*:/i.test(l))
    return line ? headerValue(line).split(';')[0].trim().toLowerCase() : ''
}

/** Rewrite one header value, keeping the rest of the header block untouched. */
function setHeader(draft: ComposeDraft, name: string, value: string): ComposeDraft {
    return {
        ...draft,
        headers: headerLines(draft.headers)
            .map((line) =>
                line.indexOf(':') > 0 && headerName(line).toLowerCase() === name.toLowerCase()
                    ? `${headerName(line)}: ${value}`
                    : line
            )
            .join('\n')
    }
}

/** Split an `a=1&b=2` string and replace one field, preserving names and order. */
function setPair(text: string, name: string, value: string): string | undefined {
    const parts = text.split('&')
    let hit = false
    const next = parts.map((part) => {
        const equals = part.indexOf('=')
        const field = equals < 0 ? part : part.slice(0, equals)
        let decoded = field
        try {
            decoded = decodeURIComponent(field.replace(/\+/g, ' '))
        } catch {
            // Keep the raw name when it is not valid percent-encoding.
        }
        if (decoded !== name) return part
        hit = true
        return `${field}=${value}`
    })
    return hit ? next.join('&') : undefined
}

function setQuery(draft: ComposeDraft, name: string, value: string): ComposeDraft {
    const hash = draft.url.indexOf('#')
    const end = hash < 0 ? draft.url.length : hash
    const start = draft.url.indexOf('?')
    if (start < 0 || start > end) return draft
    const query = setPair(draft.url.slice(start + 1, end), name, value)
    return query === undefined
        ? draft
        : { ...draft, url: draft.url.slice(0, start + 1) + query + draft.url.slice(end) }
}

function setForm(draft: ComposeDraft, name: string, value: string): ComposeDraft {
    const body = setPair(draft.body, name, value)
    return body === undefined ? draft : { ...draft, body }
}

function setJson(draft: ComposeDraft, name: string, value: string): ComposeDraft {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`("${escaped}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`)
    return pattern.test(draft.body)
        ? { ...draft, body: draft.body.replace(pattern, `$1"${value}"`) }
        : draft
}

/** Swap the last path segment, or append one when the URL has no path yet. */
function setPath(draft: ComposeDraft, value: string): ComposeDraft {
    const end = Math.min(
        ...[draft.url.indexOf('?'), draft.url.indexOf('#')].filter((index) => index >= 0),
        draft.url.length
    )
    const scheme = draft.url.indexOf('://') + 3
    const slash = draft.url.lastIndexOf('/', end - 1)
    if (slash >= scheme)
        return { ...draft, url: draft.url.slice(0, slash + 1) + value + draft.url.slice(end) }
    return { ...draft, url: draft.url.slice(0, scheme) + '/' + value + draft.url.slice(scheme) }
}

const label = (kind: string, name: string) => `${kind}: ${name}`

/** Insertion points of a draft, before any is marked. */
function candidates(draft: ComposeDraft) {
    const rows: { field: 'query' | 'header' | 'form' | 'json'; name: string; value: string }[] = []
    try {
        const url = new URL(draft.url)
        for (const [name, value] of url.searchParams) rows.push({ field: 'query', name, value })
    } catch {
        // An incomplete URL still has headers and a body.
    }
    const skip = new Set(['host', 'content-length', 'connection', 'transfer-encoding'])
    const seen = new Set<string>()
    for (const line of headerLines(draft.headers)) {
        if (line.indexOf(':') <= 0) continue
        const name = headerName(line)
        if (skip.has(name.toLowerCase()) || seen.has(name.toLowerCase())) continue
        seen.add(name.toLowerCase())
        if (name.toLowerCase() !== 'authorization')
            rows.push({ field: 'header', name, value: headerValue(line) })
    }
    const type = contentType(draft)
    if (type === 'application/x-www-form-urlencoded') {
        for (const part of draft.body.split('&')) {
            const equals = part.indexOf('=')
            if (equals <= 0) continue
            let name = part.slice(0, equals)
            try {
                name = decodeURIComponent(name.replace(/\+/g, ' '))
            } catch {
                // Use the raw name.
            }
            rows.push({ field: 'form', name, value: part.slice(equals + 1) })
        }
    } else if (type.endsWith('json')) {
        try {
            const data: unknown = JSON.parse(draft.body)
            if (data && typeof data === 'object' && !Array.isArray(data))
                for (const [name, value] of Object.entries(data))
                    if (typeof value === 'string') rows.push({ field: 'json', name, value })
        } catch {
            // Invalid JSON offers no field suggestions.
        }
    }
    return rows.filter((row) => !hasFuzzMarkerText(row.value))
}

/**
 * Suggests where a wordlist belongs: names like passwords.txt find password fields, token
 * lists find Authorization, directory lists find the URL path, and unknown lists offer
 * every value. `best` is the match worth marking automatically.
 */
export function fuzzSuggestions(
    file: string,
    draft: ComposeDraft
): { suggestions: FuzzSuggestion[]; best?: FuzzSuggestion } {
    if (!file) return { suggestions: [] }
    const kind = fuzzWordlistKind(file)
    const found: FuzzSuggestion[] = []
    const add = (suggestion: FuzzSuggestion) => {
        if (!found.some((s) => s.label === suggestion.label)) found.push(suggestion)
    }
    const synonym = kind !== 'generic' && kind !== 'path' ? synonyms[kind] : undefined

    if (kind === 'path') add({ label: 'Path', score: 0, apply: (d) => setPath(d, FUZZ_MARKER) })

    const auth = headerLines(draft.headers).find((l) => /^authorization\s*:/i.test(l))
    if (auth && kind === 'token') {
        const value = headerValue(auth)
        const prefix = /^(bearer|basic)\s+/i.exec(value)?.[0] ?? ''
        add({
            label: label('Header', headerName(auth)),
            score: 0,
            apply: (d) => setHeader(d, headerName(auth), prefix + FUZZ_MARKER)
        })
    }

    for (const row of candidates(draft)) {
        const matched = synonym ? synonym.test(row.name) : row.field === 'json'
        let apply: (draft: ComposeDraft) => ComposeDraft = (d) =>
            row.field === 'query'
                ? setQuery(d, row.name, FUZZ_MARKER)
                : row.field === 'header'
                  ? setHeader(d, row.name, FUZZ_MARKER)
                  : row.field === 'json'
                    ? setJson(d, row.name, FUZZ_MARKER)
                    : setForm(d, row.name, FUZZ_MARKER)
        // A password wordlist targets password form fields; also fuzz any HTTP Basic
        // Authorization header so captured credentials are marked too.
        if (kind === 'password' && matched && row.field === 'form') {
            const base = apply
            apply = (d) => {
                let result = base(d)
                const auth = headerLines(result.headers).find((line) =>
                    /^authorization\s*:/i.test(line)
                )
                if (auth) {
                    const value = headerValue(auth)
                    const prefix = /^(bearer|basic)\s+/i.exec(value)?.[0] ?? ''
                    result = setHeader(result, headerName(auth), prefix + FUZZ_MARKER)
                }
                return result
            }
        }
        const suggestion: FuzzSuggestion = {
            label: label(
                row.field === 'query'
                    ? 'Query'
                    : row.field === 'header'
                      ? 'Header'
                      : row.field === 'json'
                        ? 'Body JSON'
                        : 'Form',
                row.name
            ),
            score: matched ? 0 : 100,
            apply
        }
        add(suggestion)
    }

    found.sort((a, b) => a.score - b.score)
    const best = found.find((s) => s.score === 0)
    return { suggestions: found, best }
}
