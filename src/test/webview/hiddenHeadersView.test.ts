import { describe, expect, it } from 'vitest'
import {
    applyHiddenHeaders,
    hiddenNameCount,
    isHiddenHeaderName
} from '../../webview/components/HiddenHeaders'

const headers = {
    'User-Agent': 'tapline',
    'Sec-Fetch-Site': 'same-origin',
    Host: 'example.test',
    'X-Test': '1'
}
const enabled = { enabled: true, list: 'User-Agent, Sec-Fetch-*' }

describe('hidden-headers rendering', () => {
    it('filters only the display copy and reports the hidden count', () => {
        expect(applyHiddenHeaders(headers, enabled)).toEqual({
            headers: { Host: 'example.test', 'X-Test': '1' },
            hidden: 2,
            total: 4
        })
        expect(headers).toHaveProperty('User-Agent')
    })

    it('leaves headers alone when the filter is off or the list is empty', () => {
        expect(applyHiddenHeaders(headers, { enabled: false, list: 'User-Agent' }).headers).toBe(
            headers
        )
        expect(applyHiddenHeaders(headers, { enabled: true, list: '' }).hidden).toBe(0)
    })

    it('matches names the same way for editable header rows', () => {
        expect(hiddenNameCount(['User-Agent', 'Host'], enabled)).toBe(1)
        expect(isHiddenHeaderName('SEC-FETCH-SITE', enabled)).toBe(true)
        expect(isHiddenHeaderName('Host', enabled)).toBe(false)
    })
})
