import { expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    applyOobToken,
    loadWordlist,
    OOB_TOKEN,
    startFuzz,
    type FuzzReport,
    type Wordlist
} from '../../extension/fuzzing'
import { DEFAULT_WORDLISTS } from '../../shared/defaultWordlists'
import { bypassVariants } from '../../shared/bypass'
import type { ComposeRequest, Transaction } from '../../shared/model'
import type { FuzzResult } from '../../webview/types/messages'

const request: ComposeRequest = {
    url: 'https://example.test/search?q=old',
    method: 'GET',
    headers: { 'X-Test': 'one' },
    body: ''
}
const list: Wordlist = { path: 'words.txt', lines: 2, words: ['a', 'b'] }
const send = (sent: ComposeRequest[]) => async (value: ComposeRequest) => {
    sent.push(value)
    return { id: String(sent.length), status: 200 } as Transaction
}

it('reads one payload per non-empty line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tapline-fuzz-'))
    const path = join(dir, 'words.txt')
    writeFileSync(path, 'one\r\ntwo\n\nthree\n')
    try {
        expect(await loadWordlist(path)).toEqual({
            path,
            lines: 3,
            words: ['one', 'two', 'three']
        })
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

it('replaces the OOB token in wordlist payloads and request fields', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [{ path: 'oob.txt', lines: 1, words: ['http://{{OUT-OF-BAND}}/probe'] }],
        targets: [{ kind: 'body' }],
        request: {
            ...request,
            headers: { 'X-Callback': 'https://{{OUT-OF-BAND}}/h' }
        },
        oobUrl: 'abc.example',
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent[0].body).toBe('http://abc.example/probe')
    expect(sent[0].headers['X-Callback']).toBe('https://abc.example/h')
    expect(applyOobToken(request, undefined)).toBe(request)
})

it('replaces {{TARGET-DOMAIN}} with the request hostname', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [
            {
                path: 'target.txt',
                lines: 1,
                words: ['https://{{TARGET-DOMAIN}}@{{OUT-OF-BAND}}/x']
            }
        ],
        targets: [{ kind: 'body' }],
        request,
        oobUrl: 'abc.example',
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent[0].body).toBe('https://example.test@abc.example/x')
})

it('uses {{OUT-OF-BAND}} in built-in wordlists with external callback endpoints', () => {
    for (const path of [
        'builtin/xss',
        'builtin/sqli',
        'builtin/cmdi',
        'builtin/ssrf',
        'builtin/xxe',
        'builtin/jwt',
        'builtin/llm',
        'builtin/host-header'
    ]) {
        const list = DEFAULT_WORDLISTS.find((item) => item.path === path)
        expect(list?.words.some((word) => word.includes(OOB_TOKEN))).toBe(true)
    }
})

it('sends each payload at each insertion point and reports progress', async () => {
    const sent: ComposeRequest[] = []
    const reports: FuzzReport[] = []
    const run = startFuzz({
        lists: [list],
        targets: [{ kind: 'query', name: 'q' }, { kind: 'body' }],
        request,
        send: send(sent),
        report: (report) => reports.push(report)
    })
    await run.finished
    expect(sent).toHaveLength(4)
    expect(new URL(sent[0].url).searchParams.get('q')).toBe('a')
    expect(sent[2].body).toBe('a')
    expect(reports[0]).toMatchObject({ running: true, done: 0, total: 4, reset: true })
    expect(reports.at(-1)).toMatchObject({ running: false, done: 4, total: 4 })
    expect(reports.filter((r) => r.result)).toHaveLength(4)
})

it('stops after the request in flight', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [list],
        targets: [{ kind: 'body' }],
        request,
        send: send(sent),
        report: () => {}
    })
    run.stop()
    await run.finished
    expect(sent).toHaveLength(1)
})

it('applies delay between requests', async () => {
    const sent: ComposeRequest[] = []
    const start = Date.now()
    const run = startFuzz({
        lists: [{ path: 'w', lines: 3, words: ['a', 'b', 'c'] }],
        targets: [{ kind: 'body' }],
        request,
        delayMs: 20,
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent).toHaveLength(3)
    expect(Date.now() - start).toBeGreaterThanOrEqual(30)
})

it('flags replies matching the auto-calibration baseline', async () => {
    const results: FuzzResult[] = []
    let calls = 0
    const run = startFuzz({
        lists: [{ path: 'w', lines: 2, words: ['same', 'different'] }],
        targets: [{ kind: 'body' }],
        request,
        calibrate: true,
        send: async (value) => {
            calls++
            return {
                id: String(calls),
                status: 200,
                responseBytes: value.body === 'different' ? 99 : 10
            } as Transaction
        },
        report: (report) => {
            if (report.result) results.push(report.result)
        }
    })
    await run.finished
    // Two baseline requests, then the two payloads.
    expect(calls).toBe(4)
    expect(results.map((result) => result.baseline)).toEqual([true, false])
})

it('sends ready-made bypass variants instead of wordlist payloads', async () => {
    const sent: ComposeRequest[] = []
    const variants = bypassVariants(request)
    const reports: FuzzReport[] = []
    const run = startFuzz({
        lists: [],
        targets: [],
        request,
        variants,
        send: send(sent),
        report: (report) => reports.push(report)
    })
    await run.finished
    expect(sent).toHaveLength(variants.length)
    expect(reports[0]).toMatchObject({ running: true, done: 0, total: variants.length })
    expect(reports.filter((r) => r.result).map((r) => r.result?.target)).toEqual(
        variants.map(() => 'Bypass')
    )
})

it('sniper fuzzes each marker position one at a time with every payload', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [{ path: 'w', lines: 2, words: ['a', 'b'] }],
        targets: [{ kind: 'marker', index: 0 }],
        request: { ...request, body: '$FUZZ$' },
        mode: 'sniper',
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent).toHaveLength(2)
    expect(sent[0].body).toBe('a')
    expect(sent[1].body).toBe('b')
})

it('battering ram sends the same payload in every marker', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [{ path: 'w', lines: 2, words: ['x', 'y'] }],
        targets: [
            { kind: 'marker', index: 0 },
            { kind: 'marker', index: 1 }
        ],
        request: { ...request, body: '$FUZZ$|$FUZZ$' },
        mode: 'batteringRam',
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent).toHaveLength(2)
    expect(sent[0].body).toBe('x|x')
    expect(sent[1].body).toBe('y|y')
})

it('pitchfork steps N sets in parallel, length = shortest set', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [
            { path: 'a', lines: 2, words: ['a', 'b'] },
            { path: 'b', lines: 2, words: ['1', '2'] }
        ],
        targets: [
            { kind: 'marker', index: 0 },
            { kind: 'marker', index: 1 }
        ],
        request: { ...request, body: '$FUZZ$|$FUZZ$' },
        mode: 'pitchfork',
        markerToSet: { 0: 0, 1: 1 },
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent).toHaveLength(2)
    expect(sent[0].body).toBe('a|1')
    expect(sent[1].body).toBe('b|2')
})

it('cluster bomb sends the cartesian product of the sets', async () => {
    const sent: ComposeRequest[] = []
    const run = startFuzz({
        lists: [
            { path: 'a', lines: 2, words: ['a', 'b'] },
            { path: 'b', lines: 2, words: ['1', '2'] }
        ],
        targets: [
            { kind: 'marker', index: 0 },
            { kind: 'marker', index: 1 }
        ],
        request: { ...request, body: '$FUZZ$|$FUZZ$' },
        mode: 'clusterBomb',
        markerToSet: { 0: 0, 1: 1 },
        send: send(sent),
        report: () => {}
    })
    await run.finished
    expect(sent).toHaveLength(4)
    expect(sent.map((s) => s.body)).toEqual(['a|1', 'a|2', 'b|1', 'b|2'])
})

it('passes the abort signal to send so a timeout can cancel the request', async () => {
    let captured: AbortSignal | undefined
    const run = startFuzz({
        lists: [list],
        targets: [{ kind: 'body' }],
        request,
        timeoutMs: 5,
        send: async (_value, options) => {
            captured = options?.signal
            return { id: '1', status: 200 } as Transaction
        },
        report: () => {}
    })
    await run.finished
    expect(captured).toBeDefined()
    expect(typeof captured!.aborted).toBe('boolean')
})
