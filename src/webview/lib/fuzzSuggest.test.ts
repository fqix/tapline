import { describe, expect, it } from 'vitest'
import { fuzzSuggestions, fuzzWordlistKind } from './fuzzSuggest'
import type { ComposeDraft } from '../types/messages'

const draft = (patch: Partial<ComposeDraft> = {}): ComposeDraft => ({
    method: 'POST',
    url: 'https://shop.test/api/login?next=/cart',
    headers: 'Content-Type: application/x-www-form-urlencoded\nAuthorization: Basic dXNlcjpwYXNz',
    body: 'user=alice&password=hunter2',
    ...patch
})

describe('fuzz wordlist suggestions', () => {
    it('recognises common wordlist names', () => {
        expect(fuzzWordlistKind('/tmp/passwords.txt')).toBe('password')
        expect(fuzzWordlistKind('users.lst')).toBe('user')
        expect(fuzzWordlistKind('api_tokens.txt')).toBe('token')
        expect(fuzzWordlistKind('directories.txt')).toBe('path')
        expect(fuzzWordlistKind('common.txt')).toBe('generic')
    })

    it('marks the field matching a password list and keeps the others', () => {
        const plan = fuzzSuggestions('passwords.txt', draft())
        expect(plan.best?.label).toBe('Form: password')
        const next = plan.best!.apply(draft())
        expect(next.body).toBe('user=alice&password=$FUZZ$')
        expect(next.headers).toContain('Authorization: Basic $FUZZ$')
        expect(plan.suggestions.map((s) => s.label)).toContain('Form: user')
    })

    it('prefers Authorization for token lists and keeps the scheme', () => {
        const plan = fuzzSuggestions(
            'tokens.txt',
            draft({ headers: 'Authorization: Bearer abc.def' })
        )
        expect(plan.best?.label).toBe('Header: Authorization')
        expect(plan.best!.apply(draft({ headers: 'Authorization: Bearer abc.def' })).headers).toBe(
            'Authorization: Bearer $FUZZ$'
        )
    })

    it('appends a path segment for directory lists', () => {
        const plan = fuzzSuggestions('dirs.txt', draft({ url: 'https://shop.test/api?x=1' }))
        expect(plan.best?.label).toBe('Path')
        expect(plan.best!.apply(draft({ url: 'https://shop.test/api?x=1' })).url).toBe(
            'https://shop.test/$FUZZ$?x=1'
        )
    })

    it('suggests query values and JSON fields without choosing for unknown lists', () => {
        const query = fuzzSuggestions('common.txt', draft())
        expect(query.best).toBeUndefined()
        expect(query.suggestions.map((s) => s.label)).toContain('Query: next')
        const json = draft({
            headers: 'Content-Type: application/json',
            body: '{"user":"alice","age":3}'
        })
        const plan = fuzzSuggestions('values.txt', json)
        expect(plan.best!.label).toBe('Body JSON: user')
        expect(plan.best!.apply(json).body).toBe('{"user":"$FUZZ$","age":3}')
    })

    it('skips values that already carry the marker', () => {
        const marked = draft({ body: 'user=$FUZZ$&password=hunter2' })
        const plan = fuzzSuggestions('users.txt', marked)
        expect(plan.suggestions.map((s) => s.label)).not.toContain('Form: user')
        expect(plan.best?.label).toBe('Form: password')
    })
})
