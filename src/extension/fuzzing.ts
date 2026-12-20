import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { applyFuzz, type ComposeRequest, type FuzzTarget, type Transaction } from '../shared/model'
import type { BypassVariant } from '../shared/bypass'
import type { AttackMode, FuzzFile, FuzzResult } from '../webview/types/messages'

const MAX_BYTES = 5 * 1024 * 1024
export const MAX_LINES = 20000
/** Cluster bomb combinations beyond this are not materialized; the run is capped with a notice. */
const MAX_CLUSTER_COMBOS = 100_000
/** Wordlist payloads that contain this are sent with the current OOB hostname. */
export const OOB_TOKEN = '{{OUT-OF-BAND}}'
/** Wordlist payloads that contain this are sent with the target request's hostname. */
export const TARGET_TOKEN = '{{TARGET-DOMAIN}}'

/** Hostname of `url` for `{{TARGET-DOMAIN}}`; undefined when unparseable or a `$FUZZ$` host. */
function targetDomainOf(url: string): string | undefined {
    try {
        const host = new URL(url).hostname
        return host && !host.includes('$') ? host : undefined
    } catch {
        return undefined
    }
}

/** How many `$FUZZ$` markers sit in the URL path (counted before any query/fragment marker). */
function urlPathMarkerCount(url: string): number {
    try {
        const pathname = new URL(url).pathname
        return (pathname.match(/\$FUZZ\$|%24FUZZ%24/gi) ?? []).length
    } catch {
        return 0
    }
}

/**
 * Replace `{{OUT-OF-BAND}}` / `{{TARGET-DOMAIN}}` in URL, headers and text body
 * when the corresponding value is known.
 */
export function applyOobToken(
    request: ComposeRequest,
    oobUrl: string | undefined,
    targetDomain?: string
): ComposeRequest {
    if (!oobUrl && !targetDomain) return request
    const replace = (value: string) => {
        let replaced = value
        if (oobUrl) replaced = replaced.replaceAll(OOB_TOKEN, oobUrl)
        if (targetDomain) replaced = replaced.replaceAll(TARGET_TOKEN, targetDomain)
        return replaced
    }
    const headers = Object.fromEntries(
        Object.entries(request.headers).map(([name, value]) => [replace(name), replace(value)])
    )
    return {
        ...request,
        url: replace(request.url),
        headers,
        body: request.bodyEncoding ? request.body : replace(request.body)
    }
}
/** Baseline requests sent per target when auto-calibration is on. */
const CALIBRATION_REQUESTS = 2

export interface Wordlist extends FuzzFile {
    words: string[]
}

export interface FuzzReport {
    running: boolean
    done: number
    total: number
    reset?: boolean
    result?: FuzzResult
    error?: string
    runNotice?: string
}

export interface FuzzRun {
    stop(): void
    finished: Promise<void>
}

/** One step of an attack plan: which marker/target receives which payload. */
type PlanEntry =
    | { kind: 'marker'; index: number; payload: string }
    | { kind: 'target'; target: FuzzTarget; payload: string }
type Plan = PlanEntry[]

/**
 * Cartesian product of payload arrays, yielded one combination at a time so a cluster bomb
 * over two large wordlists cannot allocate hundreds of millions of arrays up front.
 * Empty input yields a single empty combination; any empty set yields nothing.
 */
function* cartesian<T>(sets: T[][]): Generator<T[]> {
    if (sets.some((set) => set.length === 0)) return
    const indices = new Array(sets.length).fill(0)
    while (true) {
        yield sets.map((set, i) => set[indices[i]]!)
        let i = sets.length - 1
        while (i >= 0) {
            indices[i]++
            if (indices[i] < sets[i].length) break
            indices[i] = 0
            i--
        }
        if (i < 0) break
    }
}

/**
 * Generate path combinations from a wordlist up to a given depth.
 * Each combination joins segments with '/'.
 * Depth 1 returns the original payloads.
 * Depth 2 returns all combinations of 2 segments, etc.
 */
function generatePathCombinations(payloads: string[], depth: number): string[] {
    if (depth <= 1) return payloads
    const results: string[] = [...payloads]
    let current = payloads
    for (let d = 2; d <= depth; d++) {
        const next: string[] = []
        for (const base of current) {
            for (const segment of payloads) {
                // Avoid double slashes and ensure proper path joining
                const combined = base.endsWith('/')
                    ? `${base}${segment}`
                    : `${base}/${segment.replace(/^\//, '')}`
                next.push(combined)
            }
        }
        results.push(...next)
        current = next
    }
    return results
}

function applyPlan(request: ComposeRequest, plan: Plan): ComposeRequest {
    const assignments: Record<number, string> = {}
    let next = request
    for (const entry of plan) {
        if (entry.kind === 'marker') assignments[entry.index] = entry.payload
        else next = applyFuzz(next, entry.target, entry.payload)
    }
    if (Object.keys(assignments).length) next = applyMarkers(next, assignments)
    return next
}

/** Replace every `$FUZZ$` occurrence in one pass; the n-th occurrence receives assignments[n]. */
function applyMarkers(
    request: ComposeRequest,
    assignments: Record<number, string>
): ComposeRequest {
    let occurrence = 0
    const replaceValue = (value: string): string =>
        value.replace(/\$FUZZ\$|%24FUZZ%24/gi, (marker) => {
            const payload = assignments[occurrence]
            occurrence++
            if (payload === undefined) return marker
            return marker.startsWith('%') ? encodeURIComponent(payload) : payload
        })
    const headers = Object.fromEntries(
        Object.entries(request.headers).map(([name, value]) => [
            replaceValue(name),
            replaceValue(value)
        ])
    )
    return { ...request, url: replaceValue(request.url), headers, body: replaceValue(request.body) }
}

/** Read a wordlist chosen in a native file dialog, one payload per non-empty line. */
export async function loadWordlist(path: string): Promise<Wordlist> {
    const file: Wordlist = { path, words: [], lines: 0 }
    try {
        const info = await stat(path)
        if (!info.isFile()) return { ...file, error: 'Not a file' }
        if (info.size > MAX_BYTES)
            return { ...file, error: `File too large (limit ${MAX_BYTES / 1024 / 1024} MB)` }
        const words = (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean)
        return {
            ...file,
            words: words.slice(0, MAX_LINES),
            lines: Math.min(words.length, MAX_LINES),
            ...(words.length > MAX_LINES ? { error: `Only the first ${MAX_LINES} lines used` } : {})
        }
    } catch (error) {
        return { ...file, error: error instanceof Error ? error.message : String(error) }
    }
}

/**
 * Send one request per payload × target through the proxy. Runs to completion
 * unless `stop()` is called; reports progress after each send and never rejects.
 */
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function startFuzz({
    lists,
    targets,
    request,
    variants,
    send,
    report,
    delayMs = 0,
    jitterMs = 0,
    maxConcurrent = 1,
    rps = null,
    stopOnFailures = 10,
    timeoutMs = 30000,
    calibrate = false,
    oobUrl,
    mode = 'sniper',
    markerToSet,
    /** One-time notice shown at the start of the run (e.g. active global delay). */
    runNotice,
    /** Recursion depth for path wordlist combinations (default: 1). */
    pathDepth = 1
}: {
    lists: Wordlist[]
    targets: FuzzTarget[]
    request: ComposeRequest
    /** Ready-made requests (401/403 bypasses); used instead of wordlists and targets. */
    variants?: BypassVariant[]
    send(request: ComposeRequest, options?: { signal?: AbortSignal }): Promise<Transaction>
    report(report: FuzzReport): void
    delayMs?: number
    jitterMs?: number
    maxConcurrent?: number
    rps?: number | null
    stopOnFailures?: number | null
    timeoutMs?: number
    calibrate?: boolean
    /** Replaces `{{OUT-OF-BAND}}` in wordlist payloads while an OOB endpoint runs. */
    oobUrl?: string
    /** Attack mode: how payload sets combine across `$FUZZ$` markers. */
    mode?: AttackMode
    /** Marker index → set index (0-based into `lists`) for Pitchfork/Cluster bomb. */
    markerToSet?: Record<number, number>
    /** One-time notice shown at the start of the run (e.g. active global delay). */
    runNotice?: string
    /** Recursion depth for path wordlist combinations (default: 1). */
    pathDepth?: number
}): FuzzRun {
    const targetDomain = targetDomainOf(request.url)
    const delay = Math.max(0, Math.floor(delayMs))
    const jitter = Math.max(0, Math.floor(jitterMs))
    const maxInFlight = Math.max(1, Math.floor(maxConcurrent))
    const rateLimit = rps === null || rps === undefined ? null : Math.max(0, Math.floor(rps))
    const stopOnFail =
        stopOnFailures === null || stopOnFailures === undefined
            ? null
            : Math.max(1, Math.floor(stopOnFailures))
    const timeout = Math.max(1, Math.floor(timeoutMs))
    const sets = lists.map((list) => list.words)
    const primarySet = sets[0] ?? []
    const markerTargets = targets.filter(
        (t): t is Extract<FuzzTarget, { kind: 'marker' }> => t.kind === 'marker'
    )
    const otherTargets = targets.filter((t) => t.kind !== 'marker')

    const plans: Plan[] = []

    if (!variants && markerTargets.length) {
        switch (mode) {
            case 'sniper': {
                // One payload set; each marker position fuzzed independently with every payload.
                // Markers sitting in the URL path use path combinations up to `pathDepth`;
                // other markers use the raw payloads.
                const pathMarkerCount = urlPathMarkerCount(request.url)
                const pathMarkers = markerTargets.filter((mt) => mt.index < pathMarkerCount)
                const plainMarkers = markerTargets.filter((mt) => mt.index >= pathMarkerCount)
                const pathPayloads =
                    pathDepth > 1 ? generatePathCombinations(primarySet, pathDepth) : primarySet
                for (const mt of plainMarkers) {
                    for (const payload of primarySet) {
                        plans.push([{ kind: 'marker', index: mt.index, payload }])
                    }
                }
                for (const mt of pathMarkers) {
                    for (const payload of pathPayloads) {
                        plans.push([{ kind: 'marker', index: mt.index, payload }])
                    }
                }
                break
            }
            case 'batteringRam':
                // One payload set; the same payload lands in every marker at once.
                for (const payload of primarySet) {
                    plans.push(
                        markerTargets.map((mt) => ({ kind: 'marker', index: mt.index, payload }))
                    )
                }
                break
            case 'pitchfork': {
                // N sets in parallel; length = shortest set.
                const pitchSets = markerTargets.map((mt, i) => {
                    const setIdx = markerToSet?.[mt.index] ?? i % sets.length
                    return sets[setIdx] ?? []
                })
                const minLen = Math.min(...pitchSets.map((set) => set.length), Infinity)
                for (let j = 0; j < minLen; j++) {
                    plans.push(
                        markerTargets.map((mt, i) => ({
                            kind: 'marker',
                            index: mt.index,
                            payload: pitchSets[i][j]
                        }))
                    )
                }
                break
            }
            case 'clusterBomb': {
                // N sets; cartesian product across sets, capped so huge wordlist pairs cannot
                // exhaust memory by materializing every combination up front.
                const comboSets = markerTargets.map((mt) => {
                    const setIdx = markerToSet?.[mt.index] ?? 0
                    return sets[setIdx] ?? []
                })
                const size = comboSets.reduce((n, set) => n * Math.max(set.length, 1), 1)
                let built = 0
                for (const combo of cartesian(comboSets)) {
                    if (built >= MAX_CLUSTER_COMBOS) break
                    plans.push(
                        combo.map((payload, i) => ({
                            kind: 'marker',
                            index: markerTargets[i].index,
                            payload
                        }))
                    )
                    built++
                }
                if (size > MAX_CLUSTER_COMBOS)
                    runNotice = `Cluster bomb capped at ${MAX_CLUSTER_COMBOS} of ${size} combinations`
                break
            }
        }
    }

    // Legacy single-wordlist path: every non-marker target × every payload of set 0.
    // Also applies when there are no `$FUZZ$` markers (the historical behaviour).
    // Depth only applies to path markers (above); it never multiplies query, header or body
    // payloads, so a deep wordlist cannot explode the run.
    if (!variants && plans.length === 0) {
        for (const target of otherTargets) {
            for (const payload of primarySet) {
                plans.push([{ kind: 'target', target, payload }])
            }
        }
    }

    let stopped = false
    let done = 0
    let consecutiveFailures = 0
    const total = variants ? variants.length : plans.length
    const finished = (async () => {
        if (!variants && (!primarySet.length || (!targets.length && !markerTargets.length))) {
            report({
                running: false,
                done: 0,
                total: 0,
                error: 'Add a wordlist and insert $FUZZ$ in the request first'
            })
            return
        }
        report({ running: true, done: 0, total, reset: true, runNotice: runNotice ?? undefined })
        // Auto-calibration: random payloads show which status/size replies are just noise.
        const baseline: { status: number; bytes: number }[] = []
        if (calibrate && !variants) {
            for (const target of targets) {
                for (let i = 0; i < CALIBRATION_REQUESTS; i++) {
                    if (stopped) break
                    try {
                        const sent = await send(applyFuzz(request, target, randomUUID()))
                        if (sent.status !== undefined && !sent.error)
                            baseline.push({ status: sent.status, bytes: sent.responseBytes })
                    } catch {
                        // A failed baseline only means less to filter against.
                    }
                }
            }
        }

        // RPS limiter state
        let rpsTokens = rateLimit !== null ? rateLimit : Infinity
        let lastRpsRefill = Date.now()
        const refillRps = () => {
            if (rateLimit === null) return
            const now = Date.now()
            const elapsed = (now - lastRpsRefill) / 1000
            rpsTokens = Math.min(rateLimit, rpsTokens + elapsed * rateLimit)
            lastRpsRefill = now
        }
        const takeRpsToken = async () => {
            if (rateLimit === null) return
            while (true) {
                refillRps()
                if (rpsTokens >= 1) {
                    rpsTokens -= 1
                    return
                }
                await wait(50)
                if (stopped) return
            }
        }

        // Concurrency control
        let inFlight = 0
        const runPlan = async (plan: Plan) => {
            if (stopped) return
            await takeRpsToken()
            if (stopped) return

            // Wait for concurrency slot
            while (inFlight >= maxInFlight) {
                await wait(50)
                if (stopped) return
            }
            if (stopped) return
            inFlight++

            try {
                // Apply delay + jitter before each request (except first)
                if (delay > 0 && done > 0) {
                    const jitterAmount = jitter > 0 ? Math.random() * jitter : 0
                    await wait(delay + jitterAmount)
                    if (stopped) return
                }

                // Send with timeout
                const controller = new AbortController()
                const timeoutId = setTimeout(() => controller.abort(), timeout)
                let sent: Transaction
                try {
                    sent = await send(
                        applyOobToken(applyPlan(request, plan), oobUrl, targetDomain),
                        {
                            signal: controller.signal
                        }
                    )
                } finally {
                    clearTimeout(timeoutId)
                }

                let payload = '(composite)'
                const markerEntry = plan.find((e) => e.kind === 'marker')
                if (markerEntry) payload = markerEntry.payload
                else if (plan[0]) payload = plan[0].payload
                const result: FuzzResult = { target: 'Attack', payload }
                result.id = sent.id
                result.status = sent.status
                result.error = sent.error
                result.baseline = baseline.some(
                    (b) => b.status === sent.status && b.bytes === sent.responseBytes
                )

                // Only 5xx, timeouts and refused connections count as failures: a 403 bypass
                // hit or a directory full of 404s must not stop the run early.
                if (sent.error || (sent.status !== undefined && sent.status >= 500)) {
                    consecutiveFailures++
                    if (stopOnFail !== null && consecutiveFailures >= stopOnFail) {
                        stopped = true
                    }
                } else {
                    consecutiveFailures = 0
                }

                done++
                report({ running: true, done, total, result })
            } catch (error) {
                if (stopped) return
                consecutiveFailures++
                if (stopOnFail !== null && consecutiveFailures >= stopOnFail) {
                    stopped = true
                }
                let payload = '(composite)'
                const markerEntry = plan.find((e) => e.kind === 'marker')
                if (markerEntry) payload = markerEntry.payload
                else if (plan[0]) payload = plan[0].payload
                const result: FuzzResult = {
                    target: 'Attack',
                    payload,
                    error: error instanceof Error ? error.message : String(error)
                }
                done++
                report({ running: true, done, total, result })
            } finally {
                inFlight--
            }
        }

        // Sequential execution for predictable order (when maxInFlight <= 1)
        // This ensures the first request is sent before any yield
        const runPlanSequential = async (plan: Plan) => {
            if (stopped) return
            // Take an RPS token only when a rate limit is configured; an unlimited run must not
            // defer its first request, so `stop()` can prevent it before anything is sent.
            if (rateLimit !== null) await takeRpsToken()
            if (stopped) return
            // Send with timeout. A failed send records one failure and continues; it must not
            // reject the whole run (the sequential path is the default).
            const controller = new AbortController()
            const timeoutId = setTimeout(() => controller.abort(), timeout)
            let sent: Transaction | undefined
            try {
                sent = await send(applyOobToken(applyPlan(request, plan), oobUrl, targetDomain), {
                    signal: controller.signal
                })
            } catch (error) {
                consecutiveFailures++
                if (stopOnFail !== null && consecutiveFailures >= stopOnFail) stopped = true
                const result: FuzzResult = {
                    target: 'Attack',
                    payload: '(composite)',
                    error: error instanceof Error ? error.message : String(error)
                }
                done++
                report({ running: true, done, total, result })
                return
            } finally {
                clearTimeout(timeoutId)
            }

            let payload = '(composite)'
            const markerEntry = plan.find((e) => e.kind === 'marker')
            if (markerEntry) payload = markerEntry.payload
            else if (plan[0]) payload = plan[0].payload
            const result: FuzzResult = { target: 'Attack', payload }
            result.id = sent!.id
            result.status = sent!.status
            result.error = sent!.error
            result.baseline = baseline.some(
                (b) => b.status === sent!.status && b.bytes === sent!.responseBytes
            )

            if (sent!.error || (sent!.status !== undefined && sent!.status >= 500)) {
                consecutiveFailures++
                if (stopOnFail !== null && consecutiveFailures >= stopOnFail) {
                    stopped = true
                }
            } else {
                consecutiveFailures = 0
            }

            done++
            report({ running: true, done, total, result })

            // Apply delay + jitter after each request (except last)
            if (delay > 0 && done < total) {
                const jitterAmount = jitter > 0 ? Math.random() * jitter : 0
                await wait(delay + jitterAmount)
            }
        }

        if (variants) {
            for (const variant of variants) {
                if (stopped) break
                await takeRpsToken()
                if (stopped) break
                if (delay > 0 && done > 0) {
                    const jitterAmount = jitter > 0 ? Math.random() * jitter : 0
                    await wait(delay + jitterAmount)
                    if (stopped) break
                }
                const result: FuzzResult = { target: 'Bypass', payload: variant.label }
                try {
                    const controller = new AbortController()
                    const timeoutId = setTimeout(() => controller.abort(), timeout)
                    let sent: Transaction
                    try {
                        sent = await send(variant.request, { signal: controller.signal })
                    } finally {
                        clearTimeout(timeoutId)
                    }
                    result.id = sent.id
                    result.status = sent.status
                    result.error = sent.error
                } catch (error) {
                    result.error = error instanceof Error ? error.message : String(error)
                }
                if (result.error || (result.status !== undefined && result.status >= 500)) {
                    consecutiveFailures++
                    if (stopOnFail !== null && consecutiveFailures >= stopOnFail) {
                        stopped = true
                    }
                } else {
                    consecutiveFailures = 0
                }
                done++
                report({ running: true, done, total, result })
            }
        } else {
            // Run plans with concurrency control
            if (maxInFlight <= 1) {
                // Sequential execution for predictable order
                for (const plan of plans) {
                    if (stopped) break
                    await runPlanSequential(plan)
                }
            } else {
                // Concurrent execution: cap in-flight work and drop finished workers so a long
                // run never queues every request at once.
                const workers: Promise<void>[] = []
                for (const plan of plans) {
                    if (stopped) break
                    const p = runPlan(plan)
                    workers.push(p)
                    p.finally(() => {
                        const i = workers.indexOf(p)
                        if (i >= 0) workers.splice(i, 1)
                    })
                    if (workers.length >= maxInFlight) await Promise.race(workers)
                }
                await Promise.all(workers)
            }
        }
        report({ running: false, done, total })
    })()
    return { stop: () => (stopped = true), finished }
}
