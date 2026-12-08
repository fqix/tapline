/**
 * Match conditions as text, one per line: `Name: value` for headers, `name=value` for
 * query parameters. A line with only a name asks for it to be present with any value.
 */
export function conditionsToText(
    conditions: Record<string, string> | undefined,
    separator: string
) {
    return Object.entries(conditions ?? {})
        .map(([name, value]) => (value === '' ? name : `${name}${separator}${value}`))
        .join('\n')
}
export function textToConditions(text: string, separator: string) {
    const conditions: Record<string, string> = {}
    for (const line of text.split('\n')) {
        const at = line.indexOf(separator.trim())
        const name = (at < 0 ? line : line.slice(0, at)).trim()
        if (name) conditions[name] = at < 0 ? '' : line.slice(at + 1).trim()
    }
    return Object.keys(conditions).length ? conditions : undefined
}
