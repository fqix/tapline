import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import {
    applyFuzz,
    fuzzTargetLabel,
    type ComposeRequest,
    type FuzzTarget,
    type Transaction
} from '../shared/model'
import type { BypassVariant } from '../shared/bypass'
import type { FuzzFile, FuzzResult } from '../webview/types/messages'

const MAX_BYTES = 5 * 1024 * 1024
export const MAX_LINES = 20000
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
}

export interface FuzzRun {
    stop(): void
    finished: Promise<void>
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
    calibrate = false,
    oobUrl
}: {
    lists: Wordlist[]
    targets: FuzzTarget[]
    request: ComposeRequest
    /** Ready-made requests (401/403 bypasses); used instead of wordlists and targets. */
    variants?: BypassVariant[]
    send(request: ComposeRequest): Promise<Transaction>
    report(report: FuzzReport): void
    delayMs?: number
    calibrate?: boolean
    /** Replaces `{{OUT-OF-BAND}}` in wordlist payloads while an OOB endpoint runs. */
    oobUrl?: string
}): FuzzRun {
    const words = lists.flatMap((list) => list.words)
    const targetDomain = targetDomainOf(request.url)
    const total = variants ? variants.length : words.length * targets.length
    const delay = Math.max(0, Math.floor(delayMs))
    let stopped = false
    let done = 0
    const finished = (async () => {
        if (!variants && (!words.length || !targets.length)) {
            report({
                running: false,
                done: 0,
                total: 0,
                error: 'Add a wordlist and insert $FUZZ$ in the request first'
            })
            return
        }
        report({ running: true, done: 0, total, reset: true })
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
        if (variants) {
            for (const variant of variants) {
                if (stopped) break
                if (delay && done) await wait(delay)
                if (stopped) break
                const result: FuzzResult = { target: 'Bypass', payload: variant.label }
                try {
                    const sent = await send(variant.request)
                    result.id = sent.id
                    result.status = sent.status
                    result.error = sent.error
                } catch (error) {
                    result.error = error instanceof Error ? error.message : String(error)
                }
                done++
                report({ running: true, done, total, result })
            }
        } else
            for (const target of targets) {
                for (const word of words) {
                    if (stopped) break
                    if (delay && done) await wait(delay)
                    if (stopped) break
                    let payload = word
                    if (oobUrl) payload = payload.replaceAll(OOB_TOKEN, oobUrl)
                    if (targetDomain) payload = payload.replaceAll(TARGET_TOKEN, targetDomain)
                    const result: FuzzResult = { target: fuzzTargetLabel(target), payload }
                    try {
                        const sent = await send(
                            applyOobToken(applyFuzz(request, target, payload), oobUrl, targetDomain)
                        )
                        result.id = sent.id
                        result.status = sent.status
                        result.error = sent.error
                        result.baseline = baseline.some(
                            (b) => b.status === sent.status && b.bytes === sent.responseBytes
                        )
                    } catch (error) {
                        result.error = error instanceof Error ? error.message : String(error)
                    }
                    done++
                    report({ running: true, done, total, result })
                }
                if (stopped) break
            }
        report({ running: false, done, total })
    })()
    return { stop: () => (stopped = true), finished }
}
