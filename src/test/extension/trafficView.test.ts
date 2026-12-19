import { describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../../shared/model'
import { nextSessionEntry } from '../../shared/model'
import type { TrustStatus } from '../../extension/environment/systemTrust'

const preferenceState = vi.hoisted(() => ({
    targets: [] as string[],
    listeners: new Set<(change: { affectsConfiguration(section: string): boolean }) => void>()
}))
vi.mock('../../extension/preferences', () => ({
    preferences: {
        get: (key: string, fallback: unknown) =>
            key === 'targets' ? preferenceState.targets : fallback,
        onDidChange: (
            listener: (change: { affectsConfiguration(section: string): boolean }) => void
        ) => {
            preferenceState.listeners.add(listener)
            return {
                dispose() {
                    preferenceState.listeners.delete(listener)
                }
            }
        }
    }
}))
vi.mock('vscode', () => import('../helpers/vscodeMock'))
const mock = await import('../helpers/vscodeMock')
const { TrafficView } = await import('../../extension/views/trafficView')

const make = (sequence: number, url: string, extra: Partial<Transaction> = {}): Transaction => {
    const u = new URL(url)
    return {
        id: `t${sequence}`,
        sequence,
        timestamp: 0,
        method: 'GET',
        url,
        host: u.hostname,
        path: u.pathname + u.search,
        scheme: u.protocol.replace(':', ''),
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
        responseBytes: 10,
        truncated: false,
        duration: 5,
        tls: u.protocol === 'https:',
        frames: [],
        ...extra
    }
}

function client(items: Transaction[]) {
    const events = new mock.EventEmitter<unknown>()
    return {
        transactions: new Map(items.map((t) => [t.id, t])),
        onEvent: events.event,
        running: true,
        port: 3606
    } as any
}

describe('TrafficView structure mode', () => {
    const items = [
        make(1, 'https://api.example.com/v1/users?page=1'),
        make(2, 'https://api.example.com/v1/users/42'),
        make(3, 'https://api.example.com/health'),
        make(4, 'http://static.example.com/'),
        make(5, 'https://api.example.com/v1/users?page=2')
    ]

    it('lists hosts, then path folders, then requests like Charles', () => {
        const view = new TrafficView(client(items))
        const hosts = view.getChildren()
        expect(hosts).toEqual([
            { kind: 'mainScreen' },
            { kind: 'projectGroup' },
            { kind: 'targetGroup' },
            { kind: 'hostDivider' },
            { kind: 'sessionsDivider' }
        ])
        const capturedHosts = view.getChildren(hosts[3])
        expect(capturedHosts).toEqual([
            { kind: 'host', host: 'api.example.com' },
            { kind: 'host', host: 'static.example.com' }
        ])
        const api = view.getChildren(capturedHosts[0])
        expect(api).toEqual([
            { kind: 'folder', host: 'api.example.com', prefix: 'health' },
            { kind: 'folder', host: 'api.example.com', prefix: 'v1' }
        ])
        // `health` is a leaf path: the folder holds the single request.
        expect(view.getChildren(api[0])).toEqual([{ kind: 'transaction', id: 't3' }])
        const v1 = view.getChildren(api[1])
        expect(v1).toEqual([{ kind: 'folder', host: 'api.example.com', prefix: 'v1/users' }])
        const users = view.getChildren(v1[0])
        expect(users).toEqual([
            { kind: 'folder', host: 'api.example.com', prefix: 'v1/users/42' },
            { kind: 'transaction', id: 't1' },
            { kind: 'transaction', id: 't5' }
        ])
        // Root requests hang directly off the host.
        expect(view.getChildren(capturedHosts[1])).toEqual([{ kind: 'transaction', id: 't4' }])
    })

    it('renders labels, counts and click commands', () => {
        const view = new TrafficView(client(items))
        const host = view.getTreeItem({ kind: 'host', host: 'api.example.com' })
        expect(host.label).toBe('api.example.com')
        expect(host.description).toBe('4')
        expect((host.command as any).command).toBe('tapline.openHost')
        const leaf = view.getTreeItem({ kind: 'transaction', id: 't1' })
        expect(leaf.label).toBe('users?page=1')
        expect(leaf.description).toContain('GET · 200')
        expect((leaf.command as any).command).toBe('tapline.open')
        expect(
            view.getTreeItem({ kind: 'folder', host: 'api.example.com', prefix: 'v1/users' }).label
        ).toBe('users')
    })

    it('shows derived sessions collapsed, with their hosts as children and unique tree IDs', () => {
        const derived = {
            id: 'derived-api.example.com',
            name: 'api.example.com',
            hostPatterns: ['api.example.com'],
            headers: { Authorization: 'Bearer secret', Cookie: 'sid=1' },
            enabled: true,
            credentials: {
                headers: { Authorization: 'Bearer secret' },
                cookies: { sid: '1' },
                queryParams: { access_token: 'tok' }
            },
            requestOriginalId: 't1',
            timestamp: 0,
            method: 'GET',
            host: 'api.example.com'
        }
        const view = new TrafficView({ ...client(items), sessions: () => [derived] } as any)
        expect(view.getTreeItem({ kind: 'sessionsDivider' }).collapsibleState).toBe(1)
        expect(view.getChildren({ kind: 'sessionsDivider' })).toEqual([
            { kind: 'session', id: 'derived-api.example.com' }
        ])
        const item = view.getTreeItem({ kind: 'session', id: 'derived-api.example.com' })
        expect(item.label).toBe('api.example.com')
        expect(item.description).toContain('GET')
        expect((item.tooltip as any).value).toContain('Authorization')
        expect((item.tooltip as any).value).not.toContain('secret')
        // Host-based, not URL-based: the host, not the originating request t1 alone.
        const sessionHosts = view.getChildren({
            kind: 'session',
            id: 'derived-api.example.com'
        })
        expect(sessionHosts).toEqual([
            { kind: 'host', host: 'api.example.com', session: 'derived-api.example.com' }
        ])
        expect(view.getTreeItem(sessionHosts[0]).id).not.toBe(
            view.getTreeItem({ kind: 'host', host: 'api.example.com' }).id
        )
        expect(view.getParent(sessionHosts[0])).toEqual({
            kind: 'session',
            id: 'derived-api.example.com'
        })
        expect(
            view
                .forSession('derived-api.example.com')
                .map((t) => t.id)
                .sort()
        ).toEqual(['t1', 't2', 't3', 't5'])
        view.dispose()
    })

    it('shows requests sent to Sessions as Sessions → host → #n pointing at the original', () => {
        const entries = [nextSessionEntry([], items[0])]
        entries.push(nextSessionEntry(entries, items[1]))
        entries.push(nextSessionEntry(entries, items[3]))
        // Numbering is incremental per host, and each entry references its transaction.
        expect(entries).toEqual([
            { id: 'api.example.com#1', host: 'api.example.com', label: '#1', transactionId: 't1' },
            { id: 'api.example.com#2', host: 'api.example.com', label: '#2', transactionId: 't2' },
            {
                id: 'static.example.com#1',
                host: 'static.example.com',
                label: '#1',
                transactionId: 't4'
            }
        ])
        const view = new TrafficView({ ...client(items), sessionEntries: () => entries } as any)
        expect(view.getTreeItem({ kind: 'sessionsDivider' }).label).toBe('Sessions')
        const hosts = view.getChildren({ kind: 'sessionsDivider' })
        expect(hosts).toEqual([
            { kind: 'sessionHost', host: 'api.example.com' },
            { kind: 'sessionHost', host: 'static.example.com' }
        ])
        expect(view.getTreeItem(hosts[0]).label).toBe('api.example.com')
        expect(view.getParent(hosts[0])).toEqual({ kind: 'sessionsDivider' })
        const leaves = view.getChildren(hosts[0])
        expect(leaves).toEqual([
            {
                kind: 'sessionEntry',
                id: 'api.example.com#1',
                host: 'api.example.com',
                label: '#1',
                transactionId: 't1'
            },
            {
                kind: 'sessionEntry',
                id: 'api.example.com#2',
                host: 'api.example.com',
                label: '#2',
                transactionId: 't2'
            }
        ])
        const leaf = view.getTreeItem(leaves[0])
        expect(leaf.label).toBe('#1')
        expect(leaf.contextValue).toBe('sessionLeaf')
        expect(view.getTreeItem(hosts[0]).contextValue).toBe('sessionHost')
        expect(view.getTreeItem({ kind: 'sessionsDivider' }).contextValue).toBe('sessionRoot')
        expect((leaf.command as any).command).toBe('tapline.open')
        expect((leaf.command as any).arguments).toEqual([leaves[0]])
        expect(view.getParent(leaves[0])).toEqual({
            kind: 'sessionHost',
            host: 'api.example.com'
        })
        expect(view.selected(leaves[0]).map((t) => t.id)).toEqual(['t1'])
        expect(view.getChildren(leaves[0])).toEqual([])
        view.dispose()
    })

    it('refreshes the tree when tapline.sessions changes', async () => {
        vi.useFakeTimers()
        const view = new TrafficView(client(items))
        const onChange = vi.fn()
        view.onDidChangeTreeData(onChange)
        for (const listener of preferenceState.listeners)
            listener({ affectsConfiguration: (section) => section === 'tapline.sessions' })
        vi.advanceTimersByTime(150)
        expect(onChange).toHaveBeenCalledTimes(1)
        view.dispose()
        vi.useRealTimers()
    })

    it('resolves sessions by host patterns for clearing, not by originating request', () => {
        const sessions = [
            {
                id: 'wild',
                name: 'wild',
                hostPatterns: ['*.example.com', '!static.example.com'],
                headers: {},
                enabled: true,
                requestOriginalId: 't4'
            },
            {
                id: 'off',
                name: 'off',
                hostPatterns: ['api.example.com'],
                headers: {},
                enabled: false
            }
        ]
        const view = new TrafficView({ ...client(items), sessions: () => sessions } as any)
        const cleared = ['t1', 't2', 't3', 't5']
        expect(
            view
                .forSession('wild')
                .map((t) => t.id)
                .sort()
        ).toEqual(cleared)
        expect(view.getChildren({ kind: 'session', id: 'wild' })).toEqual([
            { kind: 'host', host: 'api.example.com', session: 'wild' }
        ])
        // Clear all: every enabled session (the disabled one adds nothing, static is excluded).
        expect(
            view
                .forSessions()
                .map((t) => t.id)
                .sort()
        ).toEqual(cleared)
        expect(
            view
                .selected({ kind: 'session', id: 'wild' })
                .map((t) => t.id)
                .sort()
        ).toEqual(cleared)
        expect(view.forSession('missing')).toEqual([])
        view.dispose()
    })

    it('marks hosts covered by a target with a distinct icon', () => {
        preferenceState.targets = ['example.com']
        const view = new TrafficView(client(items))
        const item = view.getTreeItem({ kind: 'host', host: 'api.example.com' })

        expect(item.contextValue).toBe('host-target')
        expect((item.iconPath as InstanceType<typeof mock.ThemeIcon>).id).toBe('target')
        view.dispose()
        preferenceState.targets = []
    })

    it('highlights target subdomains under Sessions too', () => {
        preferenceState.targets = ['example.com']
        const entries = [nextSessionEntry([], items[0])]
        const derived = {
            id: 'derived-api.example.com',
            name: 'api.example.com',
            host: 'api.example.com',
            hostPatterns: ['api.example.com'],
            headers: { Authorization: 'Bearer secret' },
            enabled: true
        }
        const view = new TrafficView({
            ...client(items),
            sessionEntries: () => entries,
            sessions: () => [derived]
        } as any)
        // Host bookmarked in Sessions: subdomain of the example.com target.
        const sessionHost = view.getTreeItem({ kind: 'sessionHost', host: 'api.example.com' })
        expect(sessionHost.contextValue).toBe('sessionHost')
        expect((sessionHost.iconPath as InstanceType<typeof mock.ThemeIcon>).id).toBe('target')
        expect(
            (
                (sessionHost.iconPath as InstanceType<typeof mock.ThemeIcon>).color as
                    { id: string } | undefined
            )?.id
        ).toBe('charts.yellow')
        // The session row itself keeps its menu context but takes the target icon.
        const session = view.getTreeItem({ kind: 'session', id: 'derived-api.example.com' })
        expect(session.contextValue).toBe('session')
        expect((session.iconPath as InstanceType<typeof mock.ThemeIcon>).id).toBe('target')
        view.dispose()
        preferenceState.targets = []
    })

    it('shows configured target patterns before captured hosts with an unset context menu', () => {
        preferenceState.targets = ['example.com', '*.test.net']
        const view = new TrafficView(client(items))
        const root = view.getChildren()

        expect(root.slice(0, 3)).toEqual([
            { kind: 'mainScreen' },
            { kind: 'projectGroup' },
            { kind: 'targetGroup' }
        ])
        expect(view.getTreeItem(root[2]).label).toBe('Targets')
        const capturedHosts = view.getTreeItem(root[3])
        expect(capturedHosts.label).toBe('Hosts')
        expect((capturedHosts.iconPath as InstanceType<typeof mock.ThemeIcon>).id).toBe('globe')
        expect(capturedHosts.collapsibleState).toBe(mock.TreeItemCollapsibleState.Expanded)
        expect(view.getChildren(root[2])).toEqual([
            { kind: 'targetToken', token: 'example.com' },
            { kind: 'targetToken', token: '*.test.net' }
        ])
        expect(view.getChildren(root[3])).toEqual([
            { kind: 'host', host: 'api.example.com' },
            { kind: 'host', host: 'static.example.com' }
        ])
        expect(view.getParent({ kind: 'host', host: 'api.example.com' })).toEqual({
            kind: 'hostDivider'
        })
        const target = view.getTreeItem({ kind: 'targetToken', token: 'example.com' })
        expect(target.label).toBe('example.com')
        expect(target.contextValue).toBe('target-pin')
        expect((target.command as any).command).toBe('tapline.openTarget')
        expect(view.getParent({ kind: 'targetToken', token: 'example.com' })).toEqual({
            kind: 'targetGroup'
        })
        view.dispose()
        preferenceState.targets = []
    })

    it('always shows target and captured-host groups when both are empty', () => {
        preferenceState.targets = []
        const view = new TrafficView(client([]))

        const root = view.getChildren()
        expect(root).toEqual([
            { kind: 'mainScreen' },
            { kind: 'projectGroup' },
            { kind: 'targetGroup' },
            { kind: 'hostDivider' },
            { kind: 'sessionsDivider' }
        ])
        expect(view.getTreeItem(root[2]).label).toBe('Targets')
        expect(view.getChildren(root[2])).toEqual([])
        const capturedHosts = view.getTreeItem(root[3])
        expect(capturedHosts.label).toBe('Hosts')
        expect((capturedHosts.iconPath as InstanceType<typeof mock.ThemeIcon>).id).toBe('globe')
        expect(capturedHosts.collapsibleState).toBe(mock.TreeItemCollapsibleState.Expanded)
        expect(view.getChildren(root[3])).toEqual([])

        view.dispose()
    })

    it('shows capture actions above targets and captured hosts', () => {
        const runningClient = client([])
        const view = new TrafficView(runningClient)
        const root = view.getChildren()
        const main = view.getTreeItem(root[0])

        expect(main.label).toBe('Tapline')
        expect(main.collapsibleState).toBe(mock.TreeItemCollapsibleState.Expanded)
        const runningActions = view.getChildren(root[0])
        expect(
            runningActions.map((action) => {
                const item = view.getTreeItem(action)
                return { label: item.label, command: (item.command as any).command }
            })
        ).toEqual([
            { label: 'New Captured Terminal', command: 'tapline.openTerminal' },
            { label: 'Open Captured Browser', command: 'tapline.openBrowser' },
            { label: 'Start Intercept', command: 'tapline.startIntercepting' },
            { label: 'Clear Traffic', command: 'tapline.clear' },
            { label: 'Copy Root Certificate Path', command: 'tapline.copyCertificatePath' },
            { label: 'Install Root Certificate', command: 'tapline.installCertificate' }
        ])
        expect(view.getParent(runningActions[0])).toEqual({ kind: 'mainScreen' })

        runningClient.running = false
        const stoppedActions = view.getChildren(root[0])
        expect(
            stoppedActions.map((action) => {
                const item = view.getTreeItem(action)
                return { label: item.label, command: (item.command as any).command }
            })
        ).toEqual([
            { label: 'Start Capture', command: 'tapline.start' },
            { label: 'Open Captured Browser', command: 'tapline.openBrowser' },
            { label: 'Install Root Certificate', command: 'tapline.installCertificate' }
        ])
        view.dispose()
    })

    it('shows the certificate action matching the current trust state', () => {
        const status = { value: 'installed' as TrustStatus }
        const onDidChange = new mock.EventEmitter<TrustStatus | undefined>()
        const view = new TrafficView(client([]), {
            get status() {
                return status.value
            },
            onDidChange: onDidChange.event
        })
        const actions = () =>
            view.getChildren({ kind: 'mainScreen' }).map((node) => {
                const item = view.getTreeItem(node)
                return { label: item.label, command: (item.command as any).command }
            })

        expect(actions().at(-1)).toEqual({
            label: 'Trust Root Certificate',
            command: 'tapline.trustCertificate'
        })
        status.value = 'trusted'
        onDidChange.fire('trusted')
        expect(actions().at(-1)).toEqual({
            label: 'Uninstall Root Certificate',
            command: 'tapline.uninstallCertificate'
        })
        view.dispose()
    })

    it('resolves parents so reveal() can walk up the tree', () => {
        const view = new TrafficView(client(items))
        expect(view.getParent({ kind: 'transaction', id: 't2' })).toEqual({
            kind: 'folder',
            host: 'api.example.com',
            prefix: 'v1/users/42'
        })
        expect(
            view.getParent({ kind: 'folder', host: 'api.example.com', prefix: 'v1/users' })
        ).toEqual({ kind: 'folder', host: 'api.example.com', prefix: 'v1' })
        expect(view.getParent({ kind: 'folder', host: 'api.example.com', prefix: 'v1' })).toEqual({
            kind: 'host',
            host: 'api.example.com'
        })
        expect(view.getParent({ kind: 'transaction', id: 't4' })).toEqual({
            kind: 'host',
            host: 'static.example.com'
        })
    })

    it('selects every request under a folder or host for bulk actions', () => {
        const view = new TrafficView(client(items))
        expect(
            view
                .selected({ kind: 'folder', host: 'api.example.com', prefix: 'v1/users' })
                .map((t) => t.id)
                .sort()
        ).toEqual(['t1', 't2', 't5'])
        expect(view.selected({ kind: 'host', host: 'api.example.com' })).toHaveLength(4)
    })

    it('does not show an empty state message on the Sessions root', () => {
        const view = new TrafficView(client([]))
        const sessions = view.getTreeItem({ kind: 'sessionsDivider' })
        expect(sessions.description).toBeUndefined()
        view.dispose()
    })

    it('does not show the Sessions empty state while sent-to-Sessions hosts remain', () => {
        const entries = [nextSessionEntry([], items[0])]
        const view = new TrafficView({
            ...client(items),
            sessionEntries: () => entries
        } as any)
        expect(view.getChildren({ kind: 'sessionsDivider' })).toEqual([
            { kind: 'sessionHost', host: 'api.example.com' }
        ])
        expect(view.getTreeItem({ kind: 'sessionsDivider' }).description).toBeUndefined()
        view.dispose()
    })

    it('has no target, host or session children once the capture state is emptied', () => {
        preferenceState.targets = ['api.example.com']
        const entries = [nextSessionEntry([], items[0])]
        const sessions = [
            {
                id: 's1',
                name: 's1',
                hostPatterns: ['api.example.com'],
                headers: {},
                enabled: true
            }
        ]
        const c = {
            ...client(items),
            sessions: () => sessions,
            sessionEntries: () => entries
        } as any
        const view = new TrafficView(c)
        expect(view.getChildren({ kind: 'targetGroup' })).toEqual([
            { kind: 'targetToken', token: 'api.example.com' }
        ])
        expect(view.getChildren({ kind: 'hostDivider' })).toHaveLength(2)
        expect(view.getChildren({ kind: 'sessionsDivider' })).toHaveLength(2)

        // Emptying every source leaves no children anywhere under the dividers.
        c.transactions.clear()
        entries.length = 0
        sessions.length = 0
        preferenceState.targets = []
        for (const listener of preferenceState.listeners)
            listener({ affectsConfiguration: (section) => section === 'tapline.targets' })

        expect(view.getChildren({ kind: 'targetGroup' })).toEqual([])
        expect(view.getChildren({ kind: 'hostDivider' })).toEqual([])
        expect(view.getChildren({ kind: 'sessionsDivider' })).toEqual([])
        expect(view.getTreeItem({ kind: 'sessionsDivider' }).description).toBeUndefined()
        view.dispose()
        preferenceState.targets = []
    })
})
