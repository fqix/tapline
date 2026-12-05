import { describe, expect, it } from 'vitest'
import { isTargetRequest } from '../../shared/targets'

describe('isTargetRequest', () => {
    it('matches exact and subdomain targets', () => {
        expect(isTargetRequest('example.com', '/home', ['example.com'])).toBe(true)
        expect(isTargetRequest('api.example.com', '/users', ['example.com'])).toBe(true)
        expect(isTargetRequest('other.net', '/', ['example.com'])).toBe(false)
    })

    it('matches wildcard hosts and targeted file extensions', () => {
        expect(isTargetRequest('a.cdn.example.com', '/app.js', ['*.cdn.example.com'])).toBe(true)
        expect(isTargetRequest('example.com', '/assets/app.js?v=1', ['.js'])).toBe(true)
        expect(isTargetRequest('example.com', '/index.html', ['.js'])).toBe(false)
    })
})
