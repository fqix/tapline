import { dedupeSessions, isHostIntercepted, type Session, type Transaction } from './model'

export type StatsScope =
    | { kind: 'all' }
    | { kind: 'host'; host: string }
    | { kind: 'session'; id: string }
    | { kind: 'project'; id: string }

export interface StatsHost {
    host: string
    requests: number
}

export interface StatsStatusBreakdown {
    '2xx': number
    '3xx': number
    '4xx': number
    '5xx': number
}

export interface StatsSnapshot {
    scope: StatsScope
    running: boolean
    /** Milliseconds the capture has been running (0 when stopped). */
    duration: number
    requests: number
    inflight: number
    errors: number
    sent: number
    received: number
    status: StatsStatusBreakdown
    /** Top hosts by request count. */
    hosts: StatsHost[]
}

function statusBucket(t: Transaction): '2xx' | '3xx' | '4xx' | '5xx' | null {
    const status = t.status ?? 0
    if (status >= 200 && status < 300) return '2xx'
    if (status >= 300 && status < 400) return '3xx'
    if (status >= 400 && status < 500) return '4xx'
    if (status >= 500) return '5xx'
    return null
}

/** Build a scope-matching predicate from a `StatsScope`. Sessions are used for
 *  session scoping (host patterns), projects for project scoping (saved hosts). */
export function scopeMatcher(
    scope: StatsScope,
    sessions: Session[] = [],
    projectHosts: string[] = []
): (t: Transaction) => boolean {
    switch (scope.kind) {
        case 'all':
            return () => true
        case 'host':
            return (t) => t.host === scope.host
        case 'session': {
            const session = sessions.find((s) => s.id === scope.id && s.enabled)
            if (!session) return () => false
            return (t) => session.host === t.host || isHostIntercepted(session.hostPatterns, t.host)
        }
        case 'project': {
            const hosts = new Set(projectHosts.map((h) => h.toLowerCase()))
            return (t) => hosts.has(t.host.toLowerCase())
        }
    }
}

/** Pure aggregation over transactions matching `matches`. Used by the stats view
 *  for both the "All traffic" default and any selected host/session/project scope. */
export function aggregateStats(
    scope: StatsScope,
    transactions: readonly Transaction[],
    matches: (t: Transaction) => boolean,
    running: boolean,
    duration: number
): StatsSnapshot {
    const status: StatsStatusBreakdown = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 }
    const hostCounts = new Map<string, number>()
    let requests = 0
    let inflight = 0
    let errors = 0
    let sent = 0
    let received = 0
    for (const t of transactions) {
        if (!matches(t)) continue
        requests++
        if (t.state === 'pending') inflight++
        const bucket = statusBucket(t)
        if (bucket) status[bucket]++
        if (t.state === 'error' || (t.status ?? 0) >= 400) errors++
        sent += t.requestBytes
        received += t.responseBytes
        hostCounts.set(t.host, (hostCounts.get(t.host) ?? 0) + 1)
    }
    const hosts = [...hostCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([host, requests]) => ({ host, requests }))
    return {
        scope,
        running,
        duration,
        requests,
        inflight,
        errors,
        sent,
        received,
        status,
        hosts
    }
}
