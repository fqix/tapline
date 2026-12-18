import * as vscode from 'vscode'
import {
    dedupeSessions,
    grpcStatusName,
    sessionForHost,
    type Transaction
} from '../../shared/model'
import { isTargetHost } from '../../shared/targets'
import type { AgentClient } from '../client'
import type { CertificateTrust } from '../environment/certificateTrust'
import { preferences } from '../preferences'
import { bytes, duration, statusLabel } from '../../utils/format'

/** Charles-style structure view: host → path folders → requests. */
export type TrafficNode =
    | { kind: 'mainScreen' }
    | { kind: 'mainAction'; label: string; icon: string; command: string }
    | { kind: 'targetGroup' }
    | { kind: 'targetToken'; token: string }
    | { kind: 'hostDivider' }
    | { kind: 'sessionsDivider' }
    | { kind: 'projectGroup' }
    | { kind: 'project'; id: string; name: string; active: boolean }
    | { kind: 'host'; host: string; session?: string }
    | { kind: 'session'; id: string }
    | { kind: 'sessionHost'; host: string }
    | { kind: 'sessionEntry'; id: string; host: string; label: string; transactionId: string }
    | { kind: 'folder'; host: string; prefix: string; session?: string }
    | { kind: 'transaction'; id: string; session?: string }

const segments = (t: Transaction) => {
    const path = t.scheme === 'connect' ? '' : t.path.split('?')[0]
    return path.split('/').filter(Boolean)
}

export class TrafficView implements vscode.TreeDataProvider<TrafficNode>, vscode.Disposable {
    private readonly changed = new vscode.EventEmitter<TrafficNode | undefined>()
    readonly onDidChangeTreeData = this.changed.event
    readonly view: vscode.TreeView<TrafficNode>
    private timer?: NodeJS.Timeout
    private disposables: vscode.Disposable[] = []
    private targets = preferences.get<string[]>('targets', [])
    private readonly listProjects: () => Promise<{ id: string; name: string; active: boolean }[]>
    private projectsCache: { id: string; name: string; active: boolean }[] = []

    constructor(
        private client: AgentClient,
        private certificate?: Pick<CertificateTrust, 'status' | 'onDidChange'>,
        listProjects?: () => Promise<{ id: string; name: string; active: boolean }[]>
    ) {
        this.listProjects = listProjects ?? (async () => [])
        this.view = vscode.window.createTreeView('tapline.traffic', {
            treeDataProvider: this,
            showCollapseAll: true,
            canSelectMany: true
        })
        this.disposables.push(
            this.view,
            client.onEvent(() => this.refresh()),
            ...(certificate ? [certificate.onDidChange(() => this.refresh())] : []),
            preferences.onDidChange((change) => {
                if (
                    !change.affectsConfiguration('tapline.targets') &&
                    !change.affectsConfiguration('tapline.sessions')
                )
                    return
                if (change.affectsConfiguration('tapline.targets'))
                    this.targets = preferences.get<string[]>('targets', [])
                this.refresh()
            })
        )
        this.refresh()
        void this.refreshProjects()
    }

    async refreshProjects() {
        this.projectsCache = await this.listProjects()
        this.refresh()
    }

    setProjects(projects: { id: string; name: string; active: boolean }[]) {
        this.projectsCache = projects
        this.refresh()
    }

    /** Coalesce bursts of transaction events into one repaint. */
    refresh() {
        if (this.timer) return
        this.timer = setTimeout(() => {
            this.timer = undefined
            this.changed.fire(undefined)
            const count = this.client.transactions.size
            this.view.description = this.client.running
                ? vscode.l10n.t('{0} requests · port {1}', count, this.client.port)
                : count
                  ? vscode.l10n.t('{0} requests', count)
                  : ''
        }, 120)
    }

    private ordered(): Transaction[] {
        return [...this.client.transactions.values()].sort((a, b) => b.sequence - a.sequence)
    }

    forHost(host: string): Transaction[] {
        return this.ordered().filter((t) => t.host === host)
    }

    /** Transactions on hosts matching a session's patterns: host-based like hosts/targets, never the originating request alone. */
    forSession(id: string): Transaction[] {
        const session = (this.client.sessions?.() ?? []).find((s) => s.id === id)
        if (!session) return []
        return this.ordered().filter((t) => sessionForHost([session], t.host) !== undefined)
    }

    /** Transactions on hosts matching any enabled session listed under Sessions. */
    forSessions(): Transaction[] {
        const sessions = (this.client.sessions?.() ?? []).filter((s) => s.enabled)
        return this.ordered().filter((t) =>
            sessions.some((s) => sessionForHost([s], t.host) !== undefined)
        )
    }

    /** Requests sent to Sessions (`Sessions → host → #n`), in send order. */
    private sessionEntries() {
        return this.client.sessionEntries?.() ?? []
    }

    /** Everything under the Sessions root: entry hosts, then enabled session definitions. */
    private sessionsRootChildren(): TrafficNode[] {
        const hosts = [...new Set(this.sessionEntries().map((e) => e.host))].sort()
        return [
            ...hosts.map((host) => ({ kind: 'sessionHost' as const, host })),
            ...dedupeSessions(this.client.sessions?.() ?? [])
                .filter((s) => s.enabled)
                .map((s) => ({ kind: 'session' as const, id: s.id }))
        ]
    }

    getChildren(node?: TrafficNode): TrafficNode[] {
        if (!node) {
            return [
                { kind: 'mainScreen' },
                { kind: 'projectGroup' },
                { kind: 'targetGroup' },
                { kind: 'hostDivider' },
                { kind: 'sessionsDivider' }
            ]
        }
        if (node.kind === 'projectGroup') {
            return this.projectsCache.map((p) => ({
                kind: 'project' as const,
                id: p.id,
                name: p.name,
                active: p.active
            }))
        }
        if (node.kind === 'mainScreen') {
            const actions: TrafficNode[] = [
                this.client.running
                    ? {
                          kind: 'mainAction',
                          label: vscode.l10n.t('New Captured Terminal'),
                          icon: 'terminal',
                          command: 'tapline.openTerminal'
                      }
                    : {
                          kind: 'mainAction',
                          label: vscode.l10n.t('Start Capture'),
                          icon: 'play',
                          command: 'tapline.start'
                      },
                {
                    kind: 'mainAction',
                    label: vscode.l10n.t('Open Captured Browser'),
                    icon: 'globe',
                    command: 'tapline.openBrowser'
                }
            ]
            if (this.client.running) {
                actions.push({
                    kind: 'mainAction',
                    label: this.client.state?.intercepting
                        ? vscode.l10n.t('Stop Intercept')
                        : vscode.l10n.t('Start Intercept'),
                    icon: this.client.state?.intercepting ? 'debug-pause' : 'debug-continue',
                    command: this.client.state?.intercepting
                        ? 'tapline.stopIntercepting'
                        : 'tapline.startIntercepting'
                })
                actions.push({
                    kind: 'mainAction',
                    label: vscode.l10n.t('Clear Traffic'),
                    icon: 'trash',
                    command: 'tapline.clear'
                })
                actions.push({
                    kind: 'mainAction',
                    label: vscode.l10n.t('Copy Root Certificate Path'),
                    icon: 'copy',
                    command: 'tapline.copyCertificatePath'
                })
            }
            if (this.certificate?.status === 'installed')
                actions.push({
                    kind: 'mainAction',
                    label: vscode.l10n.t('Trust Root Certificate'),
                    icon: 'workspace-trusted',
                    command: 'tapline.trustCertificate'
                })
            else if (this.certificate?.status === 'trusted')
                actions.push({
                    kind: 'mainAction',
                    label: vscode.l10n.t('Uninstall Root Certificate'),
                    icon: 'workspace-untrusted',
                    command: 'tapline.uninstallCertificate'
                })
            else
                actions.push({
                    kind: 'mainAction',
                    label: vscode.l10n.t('Install Root Certificate'),
                    icon: 'workspace-untrusted',
                    command: 'tapline.installCertificate'
                })
            return actions
        }
        if (node.kind === 'targetGroup')
            return [...new Set(this.targets)].map((token) => ({ kind: 'targetToken', token }))
        if (node.kind === 'hostDivider')
            return [...new Set(this.ordered().map((t) => t.host))]
                .sort()
                .map((host) => ({ kind: 'host' as const, host }))
        if (node.kind === 'sessionsDivider') return this.sessionsRootChildren()
        if (node.kind === 'sessionHost')
            return this.sessionEntries()
                .filter((e) => e.host === node.host)
                .map((e) => ({ kind: 'sessionEntry' as const, ...e }))
        if (node.kind === 'session') {
            const hosts = [...new Set(this.forSession(node.id).map((t) => t.host))]
            return hosts.sort().map((host) => ({ kind: 'host' as const, host, session: node.id }))
        }
        if (
            node.kind === 'mainAction' ||
            node.kind === 'targetToken' ||
            node.kind === 'transaction' ||
            node.kind === 'sessionEntry' ||
            node.kind === 'project'
        )
            return []
        const prefix = node.kind === 'host' ? [] : node.prefix.split('/').filter(Boolean)
        const folders = new Set<string>()
        const leaves: TrafficNode[] = []
        const session = node.session ? { session: node.session } : {}
        for (const t of this.forHost(node.host).sort((a, b) => a.sequence - b.sequence)) {
            const parts = segments(t)
            if (
                parts.length < prefix.length ||
                prefix.some((p: string, i: number) => parts[i] !== p)
            )
                continue
            if (parts.length === prefix.length)
                leaves.push({ kind: 'transaction', id: t.id, ...session })
            else folders.add(parts[prefix.length])
        }
        return [
            ...[...folders].sort().map((name) => ({
                kind: 'folder' as const,
                host: node.host,
                prefix: [...prefix, name].join('/'),
                ...session
            })),
            ...leaves
        ]
    }

    getTreeItem(node: TrafficNode): vscode.TreeItem {
        if (node.kind === 'mainScreen') {
            const item = new vscode.TreeItem('Tapline', vscode.TreeItemCollapsibleState.Expanded)
            item.id = 'main-screen'
            item.description = this.client.running
                ? vscode.l10n.t('Capture is running')
                : vscode.l10n.t('Capture is stopped')
            item.iconPath = new vscode.ThemeIcon(
                this.client.running ? 'play' : 'stop',
                this.client.running
                    ? new vscode.ThemeColor('testing.iconPassed')
                    : new vscode.ThemeColor('button.secondaryForeground')
            )
            item.contextValue = 'main-screen'
            return item
        }
        if (node.kind === 'mainAction') {
            const item = new vscode.TreeItem(node.label)
            item.id = `action:${node.command}`
            const color =
                node.command === 'tapline.start'
                    ? new vscode.ThemeColor('testing.iconPassed')
                    : node.command === 'tapline.clear'
                      ? new vscode.ThemeColor('testing.iconFailed')
                      : node.command === 'tapline.startIntercepting' ||
                          node.command === 'tapline.stopIntercepting'
                        ? new vscode.ThemeColor('charts.blue')
                        : undefined
            item.iconPath = new vscode.ThemeIcon(node.icon, color)
            item.contextValue = 'main-action'
            item.command = { command: node.command, title: node.label }
            return item
        }
        if (node.kind === 'targetGroup') {
            const item = new vscode.TreeItem(
                vscode.l10n.t('Targets'),
                vscode.TreeItemCollapsibleState.Expanded
            )
            item.id = 'targets'
            item.iconPath = new vscode.ThemeIcon('target', new vscode.ThemeColor('charts.yellow'))
            item.contextValue = 'target-group'
            return item
        }
        if (node.kind === 'targetToken') {
            const item = new vscode.TreeItem(node.token)
            item.id = `target:${node.token}`
            item.iconPath = new vscode.ThemeIcon('target', new vscode.ThemeColor('charts.yellow'))
            item.contextValue = 'target-pin'
            item.tooltip = vscode.l10n.t('Configured target pattern')
            item.command = { command: 'tapline.openTarget', title: 'Open', arguments: [node] }
            return item
        }
        if (node.kind === 'hostDivider') {
            const item = new vscode.TreeItem(
                vscode.l10n.t('Hosts'),
                vscode.TreeItemCollapsibleState.Expanded
            )
            item.id = 'captured-hosts-divider'
            item.iconPath = new vscode.ThemeIcon('globe')
            item.contextValue = 'host-divider'
            return item
        }
        if (node.kind === 'sessionsDivider') {
            const item = new vscode.TreeItem(
                vscode.l10n.t('Sessions'),
                vscode.TreeItemCollapsibleState.Collapsed
            )
            item.id = 'sessions-divider'
            item.iconPath = new vscode.ThemeIcon('organization')
            item.contextValue = 'sessionRoot'
            return item
        }
        if (node.kind === 'projectGroup') {
            const item = new vscode.TreeItem(
                vscode.l10n.t('Projects'),
                vscode.TreeItemCollapsibleState.Collapsed
            )
            item.id = 'projects-divider'
            item.iconPath = new vscode.ThemeIcon('folder-library')
            item.contextValue = 'project-group'
            return item
        }
        if (node.kind === 'project') {
            const item = new vscode.TreeItem(node.name)
            item.id = `project:${node.id}`
            item.iconPath = new vscode.ThemeIcon(
                node.active ? 'check' : 'project',
                node.active ? new vscode.ThemeColor('testing.iconPassed') : undefined
            )
            item.contextValue = 'project'
            item.command = {
                command: 'tapline.project.load',
                title: vscode.l10n.t('Load project'),
                arguments: [node]
            }
            item.tooltip = vscode.l10n.t('{0} · {1}', node.name, node.id)
            if (node.active) item.description = vscode.l10n.t('Active')
            return item
        }
        if (node.kind === 'session') {
            const session = (this.client.sessions?.() ?? []).find((s) => s.id === node.id)
            const item = new vscode.TreeItem(
                session?.name ?? node.id,
                vscode.TreeItemCollapsibleState.Collapsed
            )
            item.id = `session:${node.id}`
            // Highlight when the session's origin host (or any host it covers) is a target.
            const sessionTarget =
                (session?.host && isTargetHost(session.host, this.targets)) ||
                this.forSession(node.id).some((t) => isTargetHost(t.host, this.targets))
            item.iconPath = sessionTarget
                ? new vscode.ThemeIcon('target', new vscode.ThemeColor('charts.yellow'))
                : new vscode.ThemeIcon('account')
            item.contextValue = 'session'
            if (session?.requestOriginalId) {
                item.description = `${session.method ?? ''} · ${
                    session.timestamp !== undefined
                        ? new Date(session.timestamp).toLocaleTimeString()
                        : ''
                }`
                const names = session.credentials
                    ? [
                          ...Object.keys(session.credentials.headers),
                          ...Object.keys(session.credentials.cookies),
                          ...Object.keys(session.credentials.queryParams)
                      ]
                    : Object.keys(session.headers ?? {})
                item.tooltip = new vscode.MarkdownString(
                    `**${session.name}**\n\n` +
                        `${session.method ?? ''} · ${session.host ?? ''} · ${
                            session.timestamp !== undefined
                                ? new Date(session.timestamp).toLocaleString()
                                : ''
                        }\n\n` +
                        (names.length
                            ? `${vscode.l10n.t('Credentials')}: ${names.join(', ')}`
                            : ''),
                    true
                )
            } else {
                item.tooltip = vscode.l10n.t("Hosts matching this session's patterns")
            }
            return item
        }
        if (node.kind === 'sessionHost') {
            const entries = this.sessionEntries().filter((e) => e.host === node.host)
            const item = new vscode.TreeItem(node.host, vscode.TreeItemCollapsibleState.Expanded)
            item.id = `session-host:${node.host}`
            item.description = String(entries.length)
            // Same target highlight as Hosts: subdomains of a target count too.
            const target = isTargetHost(node.host, this.targets)
            item.iconPath = target
                ? new vscode.ThemeIcon('target', new vscode.ThemeColor('charts.yellow'))
                : new vscode.ThemeIcon('globe')
            item.contextValue = 'sessionHost'
            return item
        }
        if (node.kind === 'sessionEntry') {
            const t = this.client.transactions.get(node.transactionId)
            const item = new vscode.TreeItem(node.label)
            item.id = `session-entry:${node.id}`
            item.description = t ? `${t.method} · ${statusLabel(t)}` : undefined
            item.tooltip = t
                ? new vscode.MarkdownString(
                      `**${t.method}** ${t.url}\n\n` +
                          `${t.status ?? ''} ${t.statusMessage ?? ''} · ${t.scheme}\n\n` +
                          `${t.client} · ${new Date(t.timestamp).toLocaleTimeString()}`,
                      true
                  )
                : node.label
            item.iconPath = t ? icon(t) : new vscode.ThemeIcon('bookmark')
            item.contextValue = 'sessionLeaf'
            // The stored reference sends the click back to the original request.
            item.command = { command: 'tapline.open', title: 'Open', arguments: [node] }
            return item
        }
        if (node.kind === 'host') {
            const items = this.forHost(node.host)
            const item = new vscode.TreeItem(node.host, vscode.TreeItemCollapsibleState.Collapsed)
            item.id = node.session
                ? `session:${node.session}:host:${node.host}`
                : `host:${node.host}`
            item.description = String(items.length)
            const target = isTargetHost(node.host, this.targets)
            // Red dot when any request on the host errored (4xx/5xx).
            const errored = items.some((t) => t.status !== undefined && t.status >= 400)
            const iconColor = errored
                ? new vscode.ThemeColor('testing.iconFailed')
                : target
                  ? new vscode.ThemeColor('charts.yellow')
                  : undefined
            item.iconPath = errored
                ? new vscode.ThemeIcon('error', iconColor)
                : target
                  ? new vscode.ThemeIcon('target', iconColor)
                  : new vscode.ThemeIcon(
                        items.some((t) => t.tls || t.scheme === 'connect') ? 'lock' : 'globe',
                        iconColor
                    )
            item.contextValue = target ? 'host-target' : 'host'
            item.tooltip = vscode.l10n.t(
                '{0} requests · {1} received',
                items.length,
                bytes(items.reduce((n, t) => n + t.responseBytes, 0))
            )
            item.command = { command: 'tapline.openHost', title: 'Open', arguments: [node] }
            return item
        }
        if (node.kind === 'folder') {
            const item = new vscode.TreeItem(
                node.prefix.split('/').pop()!,
                vscode.TreeItemCollapsibleState.Collapsed
            )
            item.id = node.session
                ? `session:${node.session}:folder:${node.host}/${node.prefix}`
                : `folder:${node.host}/${node.prefix}`
            item.iconPath = vscode.ThemeIcon.Folder
            item.contextValue = 'folder'
            return item
        }
        const t = this.client.transactions.get(node.id)
        if (!t) return new vscode.TreeItem('…')
        const query = t.path.includes('?') ? '?' + t.path.split('?')[1] : ''
        const leaf = t.scheme === 'connect' ? t.path : (segments(t).pop() ?? '/')
        const item = new vscode.TreeItem(`${leaf}${query}`)
        item.id = node.session ? `session:${node.session}:${t.id}` : t.id
        const grpc =
            t.grpc?.status !== undefined
                ? ` · gRPC ${t.grpc.status} ${grpcStatusName(t.grpc.status)}`
                : ''
        item.description = `${t.grpc ? 'gRPC' : t.method} · ${statusLabel(t)}${grpc}${t.state === 'pending' ? '' : ` · ${duration(t.duration)}`}${t.events ? ` · ${vscode.l10n.t('{0} events', t.events.length)}` : ''}`
        item.tooltip = new vscode.MarkdownString(
            `**${t.method}** ${t.url}\n\n` +
                `${t.status ?? ''} ${t.statusMessage ?? ''} · ${t.scheme}${t.httpVersion ? ' HTTP/' + t.httpVersion : ''}\n\n` +
                `${t.client} · ${new Date(t.timestamp).toLocaleTimeString()}` +
                (t.error ? `\n\n$(error) ${t.error}` : ''),
            true
        )
        item.iconPath = icon(t)
        item.contextValue = 'transaction'
        item.command = { command: 'tapline.open', title: 'Open', arguments: [node] }
        return item
    }

    /** The node an invoked command was called with, else the current selection. */
    nodeForCommand(node?: TrafficNode): TrafficNode | undefined {
        if (node) return node
        const selection = this.view.selection
        return selection.length ? selection[0] : undefined
    }

    getParent(node: TrafficNode): TrafficNode | undefined {
        if (node.kind === 'mainScreen' || node.kind === 'targetGroup') return undefined
        if (node.kind === 'projectGroup') return undefined
        if (node.kind === 'project') return { kind: 'projectGroup' }
        if (node.kind === 'mainAction') return { kind: 'mainScreen' }
        if (node.kind === 'targetToken') return { kind: 'targetGroup' }
        if (node.kind === 'hostDivider') return undefined
        if (node.kind === 'host')
            return node.session ? { kind: 'session', id: node.session } : { kind: 'hostDivider' }
        if (node.kind === 'sessionsDivider') return undefined
        if (node.kind === 'session') return { kind: 'sessionsDivider' }
        if (node.kind === 'sessionHost') return { kind: 'sessionsDivider' }
        if (node.kind === 'sessionEntry') return { kind: 'sessionHost', host: node.host }
        if (node.kind === 'folder') {
            const parts = node.prefix.split('/')
            const session = node.session ? { session: node.session } : {}
            return parts.length > 1
                ? {
                      kind: 'folder',
                      host: node.host,
                      prefix: parts.slice(0, -1).join('/'),
                      ...session
                  }
                : { kind: 'host', host: node.host, ...session }
        }
        const t = this.client.transactions.get(node.id)
        if (!t) return undefined
        const parts = segments(t)
        const session = node.session ? { session: node.session } : {}
        return parts.length
            ? { kind: 'folder', host: t.host, prefix: parts.join('/'), ...session }
            : { kind: 'host', host: t.host, ...session }
    }

    /** Transactions covered by a context-menu invocation: the clicked node plus the selection. */
    selected(node?: TrafficNode): Transaction[] {
        const nodes = new Map<string, TrafficNode>()
        for (const n of [...(node ? [node] : []), ...this.view.selection])
            nodes.set(JSON.stringify(n), n)
        const ids = new Set<string>()
        for (const n of nodes.values()) {
            if (n.kind === 'transaction') ids.add(n.id)
            else if (n.kind === 'sessionEntry') ids.add(n.transactionId)
            else if (n.kind === 'sessionHost')
                for (const e of this.sessionEntries().filter((e) => e.host === n.host))
                    ids.add(e.transactionId)
            else if (n.kind === 'host') for (const t of this.forHost(n.host)) ids.add(t.id)
            else if (n.kind === 'session') for (const t of this.forSession(n.id)) ids.add(t.id)
            else if (n.kind === 'folder') {
                const prefix = n.prefix.split('/')
                for (const t of this.forHost(n.host)) {
                    const parts = segments(t)
                    if (parts.length >= prefix.length && prefix.every((p, i) => parts[i] === p))
                        ids.add(t.id)
                }
            }
        }
        return [...ids].map((id) => this.client.transactions.get(id)!).filter(Boolean)
    }

    dispose() {
        clearTimeout(this.timer)
        for (const d of this.disposables) d.dispose()
        this.changed.dispose()
    }
}

function icon(t: Transaction): vscode.ThemeIcon {
    if (t.state === 'pending') return new vscode.ThemeIcon('sync~spin')
    if (t.state === 'error')
        return new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'))
    if (t.frames.length || t.scheme.startsWith('ws') || t.status === 101)
        return new vscode.ThemeIcon('plug')
    if (t.events) return new vscode.ThemeIcon('radio-tower')
    if (t.scheme === 'connect') return new vscode.ThemeIcon('lock')
    if (t.grpc?.status)
        return new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'))
    const status = t.status ?? 0
    if (status >= 500)
        return new vscode.ThemeIcon('flame', new vscode.ThemeColor('list.errorForeground'))
    if (status >= 400)
        return new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'))
    if (status >= 300) return new vscode.ThemeIcon('arrow-right')
    return new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'))
}
