import { describe, expect, it } from 'vitest'
import {
    countHidden,
    DEFAULT_HIDDEN_HEADERS,
    headerMatches,
    hideHeaders,
    isHeaderHidden,
    isValidHiddenHeaderPattern,
    normalizeHiddenHeaders,
    parseHiddenHeaders
} from '../../shared/hiddenHeaders'

describe('hidden headers', () => {
    it('ships a reasonable default list of noisy headers', () => {
        expect(DEFAULT_HIDDEN_HEADERS).toEqual(
            expect.arrayContaining([
                'User-Agent',
                'Accept-Encoding',
                'Connection',
                'Cache-Control',
                'Accept-Language',
                'DNT',
                'Upgrade-Insecure-Requests',
                'Sec-Fetch-*',
                'Sec-Ch-Ua-*'
            ])
        )
    })

    it('parses, trims, validates and deduplicates comma-separated entries', () => {
        expect(
            parseHiddenHeaders(
                ' User-Agent , Accept-Encoding, , Bad Name, *, Foo*, Foo-*bar, user-agent, Sec-Fetch-* '
            )
        ).toEqual(['User-Agent', 'Accept-Encoding', 'Sec-Fetch-*'])
        expect(normalizeHiddenHeaders('user-agent,  SEC-FETCH-* , user-agent')).toBe(
            'user-agent, SEC-FETCH-*'
        )
        expect(parseHiddenHeaders('')).toEqual([])
    })

    it('accepts exact names and the Prefix-* form only', () => {
        expect(isValidHiddenHeaderPattern('X-Test')).toBe(true)
        expect(isValidHiddenHeaderPattern('Sec-Fetch-*')).toBe(true)
        expect(isValidHiddenHeaderPattern('*')).toBe(false)
        expect(isValidHiddenHeaderPattern('Sec-*')).toBe(true)
        expect(isValidHiddenHeaderPattern('Bad Name')).toBe(false)
    })

    it('matches exactly or by prefix, case-insensitively', () => {
        expect(headerMatches('user-agent', 'User-Agent')).toBe(true)
        expect(headerMatches('Sec-Fetch-Site', 'sec-fetch-*')).toBe(true)
        expect(headerMatches('Sec-Fetch', 'Sec-Fetch-*')).toBe(false)
        expect(headerMatches('X-Test', 'X-*')).toBe(true)
        expect(headerMatches('User-Agent', '*')).toBe(false)
        expect(isHeaderHidden('Sec-Ch-Ua-Mobile', ['Sec-Ch-Ua-*'])).toBe(true)
        expect(isHeaderHidden('X-Test', ['User-Agent'])).toBe(false)
    })

    it('counts and removes hidden headers without mutating the input', () => {
        const headers = {
            'User-Agent': 'tapline',
            'Sec-Fetch-Site': 'same-origin',
            Host: 'example.test',
            'X-Test': '1'
        }
        expect(countHidden(headers, ['User-Agent', 'Sec-Fetch-*'])).toBe(2)
        expect(hideHeaders(headers, true, ['User-Agent', 'Sec-Fetch-*'])).toEqual({
            Host: 'example.test',
            'X-Test': '1'
        })
        expect(headers).toEqual({
            'User-Agent': 'tapline',
            'Sec-Fetch-Site': 'same-origin',
            Host: 'example.test',
            'X-Test': '1'
        })
    })

    it('hides nothing when disabled, empty, or given invalid patterns', () => {
        const headers = { 'User-Agent': 'tapline', Host: 'example.test' }
        expect(hideHeaders(headers, false, ['User-Agent'])).toBe(headers)
        expect(hideHeaders(headers, true, [])).toBe(headers)
        expect(hideHeaders(headers, true, ['Bad Name'])).toEqual(headers)
        expect(countHidden(headers, [])).toBe(0)
    })
})
