import { afterEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type * as vscode from 'vscode'
import type { AgentClient } from '../../extension/client'
import {
    TrafficPanel,
    readWorkspaceFile,
    type PanelActions
} from '../../extension/panels/trafficPanel'
import { DEFAULT_WORDLIST_PATHS } from '../../shared/defaultWordlists'
import type { ComposeRequest, Event, Transaction } from '../../shared/model'
import { toRow, type PanelMessage } from '../../webview/types/messages'

const ui = vi.hoisted(() => ({
    receive: undefined as undefined | ((message: PanelMessage) => void),
    post: vi.fn(),
    error: vi.fn(),
    folders: [] as { uri: { fsPath: string } }[],
    pick: [] as { fsPath: string }[],
    settings: {} as Record<string, unknown>,
    analyze: vi.fn()
}))
vi.mock('../../extension/preferences', () => ({
    preferences: {
        onDidChange: () => ({ dispose() {} }),
        get: (key: string, fallback: unknown) => ui.settings[key] ?? fallback,
        update: async (key: string, value: unknown) => {
            ui.settings[key] = value
        }
    }
}))
vi.mock('../../extension/llmAnalysis', () => ({
    analyzeTraffic: ui.analyze
}))
vi.mock('vscode', () => ({
    ViewColumn: { Active: 1 },
    env: { language: 'en' },
    workspace: {
        get workspaceFolders() {
            return ui.folders
        }
    },
    Uri: { joinPath: () => 'asset' },
    l10n: { t: (text: string) => text },
    window: {
        createWebviewPanel: () => ({
            webview: {
                onDidReceiveMessage: (listener: typeof ui.receive) => {
                    ui.receive = listener
                },
                postMessage: ui.post,
                asWebviewUri: () => 'asset'
            },
            onDidDispose() {},
            dispose() {}
        }),
        showErrorMessage: ui.error,
        showOpenDialog: vi.fn(async () => ui.pick),
        showWarningMessage: vi.fn(async () => ui.settings['analysis.allow'] ?? 'Allow')
    }
}))

afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    ui.analyze.mockReset()
    ui.settings = {}
})

const sampleTransaction = () =>
    ({
        id: 't1',
        sequence: 1,
        timestamp: 1,
        method: 'GET',
        url: 'https://example.test/',
        host: 'example.test',
        path: '/',
        scheme: 'https',
        client: '127.0.0.1:1',
        state: 'completed',
        status: 200,
        requestHeaders: {},
        responseHeaders: {},
        requestBody: '',
        responseBody: '',
        requestBinary: false,
        responseBinary: false,
        requestBytes: 0,
        responseBytes: 0,
        truncated: false,
        duration: 1,
        tls: true,
        frames: []
    }) as Transaction

it('reads, toggles and normalizes the hidden-headers preference', async () => {
    ui.settings = {
        'hiddenHeaders.enabled': true,
        'hiddenHeaders.list': 'User-Agent, Sec-Fetch-*'
    }
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        {
            transactions: new Map(),
            rules: () => [],
            onEvent: () => ({ dispose() {} }),
            output: { error() {} }
        } as unknown as AgentClient,
        {} as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        expect(ui.post).toHaveBeenCalledWith({
            type: 'uiHiddenHeaders',
            enabled: true,
            list: 'User-Agent, Sec-Fetch-*'
        })
        ui.receive!({ type: 'uiHiddenHeadersGet' })
        expect(ui.post).toHaveBeenLastCalledWith({
            type: 'uiHiddenHeaders',
            enabled: true,
            list: 'User-Agent, Sec-Fetch-*'
        })
        ui.receive!({ type: 'uiHiddenHeadersSetEnabled', enabled: false })
        await vi.waitFor(() =>
            expect(ui.post).toHaveBeenLastCalledWith({
                type: 'uiHiddenHeaders',
                enabled: false,
                list: 'User-Agent, Sec-Fetch-*'
            })
        )
        ui.receive!({
            type: 'uiHiddenHeadersSetList',
            list: ' user-agent , Bad Name, SEC-FETCH-* , user-agent '
        })
        await vi.waitFor(() =>
            expect(ui.post).toHaveBeenLastCalledWith({
                type: 'uiHiddenHeaders',
                enabled: false,
                list: 'user-agent, SEC-FETCH-*'
            })
        )
        expect(ui.settings['hiddenHeaders.list']).toBe('user-agent, SEC-FETCH-*')
    } finally {
        panel.dispose()
    }
})

it('retries a failed AI traffic analysis from a request action', async () => {
    const transaction = sampleTransaction()
    ui.settings = {
        'mcp.analysisMode': 'metadata',
        'mcp.analysisScope': 'all'
    }
    ui.analyze.mockRejectedValueOnce(new Error('model unavailable')).mockResolvedValueOnce({
        summary: 'No issues',
        findings: []
    })
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        {
            transactions: new Map([[transaction.id, transaction]]),
            rules: () => [],
            onEvent: () => ({ dispose() {} }),
            output: { error() {} }
        } as unknown as AgentClient,
        {} as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        await vi.waitFor(() =>
            expect(
                ui.post.mock.calls.some(
                    ([message]) => message.type === 'rows' && message.rows[0]?.aiError
                )
            ).toBe(true)
        )
        panel.retryAnalysis(transaction.id)
        await vi.waitFor(() => expect(ui.analyze).toHaveBeenCalledTimes(2))
        await vi.waitFor(() =>
            expect(
                ui.post.mock.calls.some(
                    ([message]) =>
                        message.type === 'rows' &&
                        message.rows[0]?.id === transaction.id &&
                        !message.rows[0]?.aiError
                )
            ).toBe(true)
        )
    } finally {
        panel.dispose()
    }
})

it('waits for a manual MCP analysis when the mode is manual', async () => {
    const transaction = sampleTransaction()
    ui.settings = {
        'mcp.analysisTrigger': 'manual',
        'mcp.analysisMode': 'metadata',
        'mcp.analysisScope': 'all'
    }
    ui.analyze.mockResolvedValue({ summary: 'No issues', findings: [] })
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        {
            transactions: new Map([[transaction.id, transaction]]),
            rules: () => [],
            onEvent: () => ({ dispose() {} }),
            output: { error() {} }
        } as unknown as AgentClient,
        {} as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(ui.analyze).not.toHaveBeenCalled()
        panel.retryAnalysis(transaction.id)
        await vi.waitFor(() => expect(ui.analyze).toHaveBeenCalledTimes(1))
    } finally {
        panel.dispose()
    }
})

it('batches evictions with updates, including requests evicted before their first flush', () => {
    vi.useFakeTimers()
    let emit!: (event: Event) => void
    const make = (id: string) =>
        ({ id, scheme: 'http', responseHeaders: {}, frames: [] }) as unknown as Transaction
    const old = make('old')
    const keep = make('keep')
    const transactions = new Map([
        ['old', old],
        ['keep', keep]
    ])
    const client = {
        transactions,
        rules: () => [],
        onEvent: (listener: typeof emit) => {
            emit = listener
            return { dispose() {} }
        }
    }
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        client as unknown as AgentClient,
        {} as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        ui.post.mockClear()
        const transient = make('transient')
        transactions.set(transient.id, transient)
        emit({ type: 'transaction', transaction: transient })
        transactions.delete('old')
        transactions.delete('transient')
        emit({ type: 'removed', ids: ['old', 'transient'] })
        const latest = make('latest')
        transactions.set(latest.id, latest)
        emit({ type: 'transaction', transaction: latest })
        expect(ui.post).not.toHaveBeenCalled()
        vi.advanceTimersByTime(150)
        expect(ui.post).toHaveBeenCalledExactlyOnceWith({
            type: 'rows',
            reset: false,
            rows: [toRow(latest)],
            removed: ['transient', 'old']
        })
        ui.post.mockClear()
        transactions.delete('keep')
        emit({ type: 'removed', ids: ['keep'] })
        vi.advanceTimersByTime(150)
        expect(ui.post).toHaveBeenCalledExactlyOnceWith({
            type: 'rows',
            reset: false,
            rows: [],
            removed: ['keep']
        })
    } finally {
        panel.dispose()
    }
})

it('reads curl @file only from inside the workspace folders', async () => {
    // A pasted curl command is untrusted text, so `-d @file` must not be able to
    // name a path outside the folders the user opened.
    const root = mkdtempSync(join(tmpdir(), 'tapline-curl-'))
    const outside = mkdtempSync(join(tmpdir(), 'tapline-secret-'))
    writeFileSync(join(root, 'body.json'), '{"in":true}')
    mkdirSync(join(root, 'nested'))
    writeFileSync(join(root, 'nested', 'deep.txt'), 'nested')
    writeFileSync(join(outside, 'id_rsa'), 'PRIVATE KEY')
    ui.folders = [{ uri: { fsPath: root } }]
    try {
        expect((await readWorkspaceFile('body.json'))?.toString()).toBe('{"in":true}')
        expect((await readWorkspaceFile('nested/deep.txt'))?.toString()).toBe('nested')
        // Traversal out of the folder, an absolute path elsewhere, and a symlink that
        // points out of it all resolve outside the root and are refused.
        expect(await readWorkspaceFile(join('..', basename(outside), 'id_rsa'))).toBeUndefined()
        expect(await readWorkspaceFile(join(outside, 'id_rsa'))).toBeUndefined()
        symlinkSync(join(outside, 'id_rsa'), join(root, 'link'))
        expect(await readWorkspaceFile('link')).toBeUndefined()
        // An absolute path that genuinely is inside the workspace still works.
        expect((await readWorkspaceFile(join(root, 'body.json')))?.toString()).toBe('{"in":true}')
        // No workspace at all: nothing is readable.
        ui.folders = []
        expect(await readWorkspaceFile('body.json')).toBeUndefined()
    } finally {
        ui.folders = []
        rmSync(root, { recursive: true, force: true })
        rmSync(outside, { recursive: true, force: true })
    }
})

it('offers the built-in wordlists without loading files', () => {
    const client = {
        transactions: new Map(),
        rules: () => [],
        sessions: () => [],
        onEvent: () => ({ dispose() {} })
    }
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        client as unknown as AgentClient,
        {} as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        const files = ui.post.mock.calls.find(([message]) => message.type === 'fuzzFiles')?.[0]
        expect(files.files.map((file: { path: string }) => file.path)).toEqual(
            DEFAULT_WORDLIST_PATHS
        )
    } finally {
        panel.dispose()
    }
})

it('opens the fuzzer with a captured request prefilled', () => {
    const client = {
        transactions: new Map(),
        rules: () => [],
        sessions: () => [],
        onEvent: () => ({ dispose() {} })
    }
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        client as unknown as AgentClient,
        {} as PanelActions
    )
    const draft = {
        method: 'POST',
        url: 'https://example.test/login',
        headers: 'Content-Type: application/json',
        body: '{"user":"admin"}',
        replayOf: 't1'
    }
    try {
        panel.showFuzzer(draft)
        ui.receive!({ type: 'ready' })
        expect(ui.post).toHaveBeenCalledWith({
            type: 'fuzzStatus',
            running: false,
            done: 0,
            total: 0,
            reset: true
        })
        expect(ui.post).toHaveBeenCalledWith({
            type: 'pane',
            pane: 'composer',
            draft
        })
    } finally {
        panel.dispose()
    }
})

it('loads a wordlist on demand and runs with edited payloads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tapline-fuzz-'))
    const path = join(dir, 'words.txt')
    writeFileSync(path, 'original\n')
    const sent: string[] = []
    const panel = new TrafficPanel(
        {} as vscode.ExtensionContext,
        {
            transactions: new Map(),
            rules: () => [],
            onEvent: () => ({ dispose() {} })
        } as unknown as AgentClient,
        {
            fuzz: async (request: ComposeRequest) => {
                sent.push(request.body)
                return { id: '1', status: 200 } as Transaction
            }
        } as unknown as PanelActions
    )
    try {
        panel.show()
        ui.receive!({ type: 'ready' })
        // A path the dialog never picked is refused, never read from disk.
        ui.receive!({ type: 'readFuzzList', path: '/etc/hostname' })
        await vi.waitFor(() => expect(ui.error).toHaveBeenCalled())
        expect(ui.post).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'fuzzList', path: '/etc/hostname' })
        )
        ui.pick = [{ fsPath: path }]
        ui.receive!({ type: 'pickFuzzFiles' })
        await vi.waitFor(() =>
            expect(ui.post).toHaveBeenCalledWith(expect.objectContaining({ type: 'fuzzFiles' }))
        )
        ui.receive!({ type: 'readFuzzList', path })
        await vi.waitFor(() =>
            expect(ui.post).toHaveBeenCalledWith({
                type: 'fuzzList',
                path,
                words: ['original']
            })
        )
        ui.receive!({
            type: 'startFuzz',
            start: {
                request: {
                    url: 'https://example.test/',
                    method: 'POST',
                    headers: {},
                    body: '$FUZZ$'
                },
                mode: 'sniper',
                files: [{ path }],
                targets: [{ kind: 'marker', index: 0 }],
                words: { [path]: ['edited'] }
            }
        })
        await vi.waitFor(() => expect(sent).toEqual(['edited']))
    } finally {
        panel.dispose()
        rmSync(dir, { recursive: true, force: true })
    }
})
