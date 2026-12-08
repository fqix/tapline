import { describe, expect, it } from 'vitest'
import { conditionsToText, textToConditions } from './conditions'

describe('rule match conditions as text', () => {
    it('reads one header condition per line', () => {
        const text = 'X-Env: staging\nAuthorization: Bearer a:b\nX-Present\n\n  : orphan'
        expect(textToConditions(text, ': ')).toEqual({
            'X-Env': 'staging',
            Authorization: 'Bearer a:b',
            'X-Present': ''
        })
        expect(textToConditions('  \n', ': ')).toBeUndefined()
    })

    it('reads query conditions and keeps = inside a value', () => {
        expect(textToConditions('debug\nuser=42\nfilter=a=b', '=')).toEqual({
            debug: '',
            user: '42',
            filter: 'a=b'
        })
    })

    it('writes conditions back the way they are read', () => {
        for (const [conditions, separator] of [
            [{ 'X-Env': 'staging', 'X-Present': '' }, ': '],
            [{ debug: '', user: '42' }, '=']
        ] as const)
            expect(textToConditions(conditionsToText(conditions, separator), separator)).toEqual(
                conditions
            )
        expect(conditionsToText(undefined, '=')).toBe('')
    })
})
