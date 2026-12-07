import { expect, it } from 'vitest'
import { defaultNoiseFilters, isNoise, noiseTokenKey, NOISE_GROUPS } from '../../shared/noise'

it('starts with every group enabled', () => {
    expect(NOISE_GROUPS.every((group) => defaultNoiseFilters[group.id])).toBe(true)
    expect(Object.values(defaultNoiseFilters).every(Boolean)).toBe(true)
})

it('matches CDN hosts, extensions and their subdomains', () => {
    expect(isNoise('d123.cloudfront.net', '/app.js', defaultNoiseFilters)).toBe(true)
    expect(isNoise('cdn.example.com', '/assets/app.css', defaultNoiseFilters)).toBe(true)
    expect(isNoise('www.google-analytics.com', '/collect', defaultNoiseFilters)).toBe(true)
    expect(isNoise('api.example.com', '/v1/users', defaultNoiseFilters)).toBe(false)
})

it('ignores the query string and turned-off groups', () => {
    expect(isNoise('example.com', '/image.png?w=1', defaultNoiseFilters)).toBe(true)
    expect(
        isNoise('example.com', '/image.png?w=1', { ...defaultNoiseFilters, extensions: false })
    ).toBe(false)
})

it('can enable and disable individual patterns within a group', () => {
    const cloudfront = noiseTokenKey('cdn', '*.cloudfront.net')
    const filters = { ...defaultNoiseFilters, [cloudfront]: false }
    expect(isNoise('d123.cloudfront.net', '/app.js', filters)).toBe(false)
    expect(isNoise('assets.fastly.net', '/app.js', filters)).toBe(true)

    const analytics = noiseTokenKey('analytics', '*.google-analytics.com')
    expect(
        isNoise('www.google-analytics.com', '/collect', {
            ...defaultNoiseFilters,
            [analytics]: false
        })
    ).toBe(false)
    expect(isNoise('d123.cloudfront.net', '/app.js', { ...defaultNoiseFilters, cdn: false })).toBe(
        false
    )
})
