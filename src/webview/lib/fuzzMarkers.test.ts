import { expect, it } from 'vitest'
import type { ComposeRequest } from '../../shared/model'
import { fuzzMarkerLocations } from './fuzzMarkers'

const request = (patch: Partial<ComposeRequest> = {}): ComposeRequest => ({
    method: 'POST',
    url: 'https://example.test/api?token=$FUZZ$',
    headers: { Authorization: 'Basic user:$FUZZ$' },
    body: '',
    ...patch
})

it('lists independently selectable URL and authorization markers', () => {
    expect(fuzzMarkerLocations(request())).toEqual([
        { location: 'Params', element: 'token', targetIndex: 0 },
        { location: 'Authorization', element: 'password', targetIndex: 1 }
    ])
    expect(
        fuzzMarkerLocations(
            request({ url: 'https://example.test/api', headers: { 'X-$FUZZ$': 'one' } })
        )
    ).toEqual([{ location: 'Headers', element: 'X-$FUZZ$', targetIndex: 0 }])
})

it('lists markers that were percent-encoded by query editing', () => {
    expect(
        fuzzMarkerLocations(
            request({
                url: 'https://example.test/api?token=before%24FUZZ%24after',
                headers: {},
                body: ''
            })
        )
    ).toEqual([{ location: 'Params', element: 'token', targetIndex: 0 }])
})

it('labels marked URL paths and basic-auth credentials separately', () => {
    expect(
        fuzzMarkerLocations(
            request({
                url: 'https://example.test/$FUZZ$/item',
                headers: { Authorization: 'Basic $FUZZ$:password' }
            })
        )
    ).toEqual([
        { location: 'URL', element: 'path', targetIndex: 0 },
        { location: 'Authorization', element: 'username', targetIndex: 1 }
    ])
})

it('lists each marked body field independently', () => {
    expect(
        fuzzMarkerLocations(
            request({
                url: 'https://example.test/api',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'user=$FUZZ$&token=$FUZZ$'
            })
        )
    ).toEqual([
        { location: 'Body', element: 'user', targetIndex: 0 },
        { location: 'Body', element: 'token', targetIndex: 1 }
    ])

    expect(
        fuzzMarkerLocations(
            request({
                url: 'https://example.test/api',
                headers: { 'Content-Type': 'application/json' },
                body: '{"user":{"name":"$FUZZ$"},"query":"$FUZZ$"}'
            })
        )
    ).toEqual([
        { location: 'Body', element: 'user.name', targetIndex: 0 },
        { location: 'Body', element: 'query', targetIndex: 1 }
    ])
})

it('returns nothing when no value is marked', () => {
    expect(
        fuzzMarkerLocations(
            request({
                url: 'https://example.test/api',
                headers: {},
                body: ''
            })
        )
    ).toEqual([])
})
