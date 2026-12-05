import { hasFuzzMarkerText, type ComposeRequest } from '../../shared/model'

/** One independently selectable `$FUZZ$` occurrence in the request. */
export interface MarkedLocation {
    location: string
    element: string
    targetIndex: number
}

const markerMatches = (value: string) => value.match(/\$FUZZ\$|%24FUZZ%24/gi) ?? []

function decode(value: string) {
    try {
        return decodeURIComponent(value.replace(/\+/g, ' '))
    } catch {
        return value
    }
}

function urlLocations(url: string, nextIndex: () => number): MarkedLocation[] {
    const rows: MarkedLocation[] = []
    const queryStart = url.indexOf('?')
    const hashStart = url.indexOf('#')
    const authorityStart = url.indexOf('://') + 3
    const authorityDelimiter = authorityStart >= 3 ? url.slice(authorityStart).search(/[/?#]/) : -1
    const authorityEnd =
        authorityStart >= 3
            ? authorityDelimiter < 0
                ? url.length
                : authorityStart + authorityDelimiter
            : -1

    const append = (value: string, location: string, element: string) => {
        for (const _match of markerMatches(value))
            rows.push({ location, element, targetIndex: nextIndex() })
    }

    const rawMarkers = [...url.matchAll(/\$FUZZ\$|%24FUZZ%24/gi)]
    for (const marker of rawMarkers) {
        const index = marker.index ?? 0
        if (hashStart >= 0 && index > hashStart) {
            append(marker[0], 'URL', 'fragment')
        } else if (queryStart >= 0 && index > queryStart) {
            const queryEnd = hashStart >= 0 ? hashStart : url.length
            const start = url.lastIndexOf('&', index)
            const end = url.indexOf('&', index)
            const segment = url.slice(
                start > queryStart ? start + 1 : queryStart + 1,
                end >= 0 && end < queryEnd ? end : queryEnd
            )
            const equals = segment.indexOf('=')
            const name = decode(equals < 0 ? segment : segment.slice(0, equals))
            const valueStart = equals < 0 ? segment.length : equals + 1
            const markerOffset = index - (start > queryStart ? start + 1 : queryStart + 1)
            append(
                marker[0],
                'Params',
                markerOffset < valueStart ? name || '(name)' : name || '(value)'
            )
        } else if (authorityEnd >= 0 && index >= authorityStart && index < authorityEnd) {
            append(marker[0], 'URL', 'host')
        } else {
            append(marker[0], 'URL', 'path')
        }
    }
    return rows
}

function headerLocations(headers: Record<string, string>, nextIndex: () => number) {
    const rows: MarkedLocation[] = []
    for (const [name, value] of Object.entries(headers)) {
        const nameMarkers = markerMatches(name)
        for (const _marker of nameMarkers)
            rows.push({ location: 'Headers', element: name, targetIndex: nextIndex() })
        const valueMarkers = [...value.matchAll(/\$FUZZ\$|%24FUZZ%24/gi)]
        const auth = name.toLowerCase() === 'authorization'
        const basicPrefix = /^Basic\s+/i.exec(value)?.[0].length ?? 0
        const basicSeparator = value.indexOf(':', basicPrefix)
        for (const marker of valueMarkers) {
            const element = !auth
                ? name
                : basicPrefix > 0 && basicSeparator >= 0
                  ? (marker.index ?? 0) < basicSeparator
                      ? 'username'
                      : 'password'
                  : /^Bearer\s/i.test(value)
                    ? 'token'
                    : 'value'
            rows.push({
                location: auth ? 'Authorization' : 'Headers',
                element,
                targetIndex: nextIndex()
            })
        }
    }
    return rows
}

function bodyLocations(body: string, contentType: string, nextIndex: () => number) {
    const rows: MarkedLocation[] = []
    const append = (value: string, element: string) => {
        for (const _marker of markerMatches(value))
            rows.push({ location: 'Body', element, targetIndex: nextIndex() })
    }

    if (contentType === 'application/x-www-form-urlencoded') {
        for (const segment of body.split('&')) {
            const equals = segment.indexOf('=')
            const name = decode(equals < 0 ? segment : segment.slice(0, equals))
            const value = equals < 0 ? '' : segment.slice(equals + 1)
            append(equals < 0 ? segment : segment.slice(0, equals), `${name || '(name)'} (name)`)
            append(value, name || '(value)')
        }
        return rows
    }

    if (contentType.endsWith('json')) {
        try {
            const visit = (value: unknown, path: string) => {
                if (typeof value === 'string') {
                    append(value, path || 'JSON value')
                } else if (Array.isArray(value)) {
                    value.forEach((item, index) => visit(item, `${path}[${index}]`))
                } else if (value && typeof value === 'object') {
                    for (const [name, item] of Object.entries(value)) {
                        const child = path ? `${path}.${name}` : name
                        append(name, `${child} (name)`)
                        visit(item, child)
                    }
                }
            }
            visit(JSON.parse(body) as unknown, '')
            return rows
        } catch {
            // Invalid JSON is shown as one raw body value below.
        }
    }

    append(body, 'raw body')
    return rows
}

/** Table rows for every independently selectable marker in a request. */
export function fuzzMarkerLocations(request: ComposeRequest): MarkedLocation[] {
    let index = 0
    const nextIndex = () => index++
    const contentType = Object.entries(request.headers)
        .find(([name]) => name.toLowerCase() === 'content-type')?.[1]
        ?.split(';')[0]
        .trim()
        .toLowerCase()

    const rows = [
        ...urlLocations(request.url, nextIndex),
        ...headerLocations(request.headers, nextIndex),
        ...bodyLocations(request.body, contentType ?? '', nextIndex)
    ]

    // Keep malformed or non-text values visible rather than silently hiding a marker.
    const expected = [request.url, ...Object.entries(request.headers).flat(), request.body].reduce(
        (count, value) => count + (hasFuzzMarkerText(value) ? markerMatches(value).length : 0),
        0
    )
    while (rows.length < expected)
        rows.push({ location: 'Request', element: 'Marked value', targetIndex: nextIndex() })
    return rows
}
