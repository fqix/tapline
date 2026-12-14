import { expect, it } from 'vitest'
import { DEFAULT_WORDLISTS, DEFAULT_WORDLIST_PATHS } from '../../shared/defaultWordlists'

it('ships distinct, non-empty one-line payload lists by default', () => {
    expect(DEFAULT_WORDLISTS.length).toBeGreaterThan(0)
    expect(new Set(DEFAULT_WORDLIST_PATHS).size).toBe(DEFAULT_WORDLIST_PATHS.length)
    for (const list of DEFAULT_WORDLISTS) {
        expect(list.path).toMatch(/^builtin\//)
        expect(list.words.length).toBeGreaterThan(0)
        expect(new Set(list.words).size).toBe(list.words.length)
        for (const word of list.words) expect(word).not.toMatch(/[\r\n]/)
    }
})

it('uses placeholders instead of hardcoded test domains', () => {
    const words = DEFAULT_WORDLISTS.flatMap((list) => list.words).join('\n')
    expect(words).not.toMatch(/evil\.com|target\.com|example\.com|attacker\.com|malicious\.com/)
})

it('covers the checklist categories that work as request payloads', () => {
    const paths = new Set(DEFAULT_WORDLIST_PATHS)
    for (const path of [
        'builtin/xss',
        'builtin/sqli',
        'builtin/nosqli',
        'builtin/cmdi',
        'builtin/lfi',
        'builtin/ssrf',
        'builtin/ssti',
        'builtin/xxe',
        'builtin/graphql',
        'builtin/jwt',
        'builtin/deserialization',
        'builtin/cache-deception',
        'builtin/cache-poisoning',
        'builtin/llm',
        'builtin/business-logic',
        'builtin/mass-assignment',
        'builtin/auth',
        'builtin/file-upload',
        'builtin/discovery',
        'builtin/access-control',
        'builtin/cors',
        'builtin/host-header',
        'builtin/open-redirect',
        'builtin/prototype-pollution'
    ])
        expect(paths.has(path)).toBe(true)
})
