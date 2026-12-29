import { SettingsPanel, synchronizeVSCodeProxy, updateVSCodeProxy } from './panels/settingsPanel'
import { WordlistsPanel } from './panels/wordlistsPanel'
import { preferences } from './preferences'
import { oob } from './oob'
import { applyOobToken } from './fuzzing'
import { startFuzz } from './fuzzing'
import { securityVariants, type SecurityModule } from '../shared/security'
import * as vscode from 'vscode'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import {
    clearAllSessions,
    clearHostSessions,
    clearSession,
    highlightColors,
    toCurl,
    toHAR,
    type ComposeRequest,
    type HighlightColor,
    type ProjectMeta,
    type Session,
    type Transaction
} from '../shared/model'
import { AgentClient } from './client'
import {
    createProject,
    deleteProject,
    getActiveProjectId,
    listProjects,
    loadProject,
    projectHosts,
    saveProject,
    setActiveProjectId
} from './projects'
import { ComparisonDocuments } from './providers/comparisonDocuments'
import { TransactionDocuments } from './providers/transactionDocuments'
import { CaptureEnvironment } from './environment/captureEnvironment'
import { CapturedBrowser } from './environment/capturedBrowser'
import { CertificateTrust } from './environment/certificateTrust'
import { ProtoIndex } from './environment/protoIndex'
import { TrafficView, type TrafficNode } from './views/trafficView'
import { StatsView } from './views/statsView'
import { TrafficPanel, type PanelActions } from './panels/trafficPanel'
import { composeDraft, type ComposeDraft } from '../webview/types/messages'
import { configureMcp } from './commands/mcp'

let client: AgentClient | undefined

/** What `activate` returns; the end-to-end tests drive the extension through it. */
export interface TaplineApi {
    client: AgentClient
    setVSCodeProxy(enabled: boolean): Promise<void>
}

export async function activate(context: vscode.ExtensionContext): Promise<TaplineApi> {
    await preferences.initialize(context)
    client = new AgentClient(context)
    if (preferences.migrated)
        client.output.info(
            `Migrated legacy settings: ${preferences.migrated.join(', ') || 'none found'}`
        )
    if (preferences.unsaved.length)
        client.output.warn(
            `Settings storage did not keep: ${preferences.unsaved.join(', ')}. They fall back to their defaults.`
        )
    const certificate = new CertificateTrust(client)
    const view = new TrafficView(client, async () => {
        const { projects, activeId } = await listProjects(context)
        return projects.map((p) => ({
            id: p.id,
            name: p.name,
            active: p.id === activeId
        }))
    })
    void view.refreshProjects()
    const statsView = new StatsView(client, view.view, (id: string) => projectHosts(context, id))
    context.subscriptions.push(
        statsView,
        vscode.window.registerWebviewViewProvider('tapline.stats', statsView)
    )
    const documents = new TransactionDocuments(client)
    const comparisons = new ComparisonDocuments()
    const environment = new CaptureEnvironment(context, client)
    const capturedBrowser = new CapturedBrowser(client, context.globalStorageUri.fsPath)
    const protos = new ProtoIndex(client)
    const byId = (id: string) => {
        const t = client!.transactions.get(id)
        if (!t) throw new Error(vscode.l10n.t('This request is no longer available.'))
        return t
    }
    const openText = (t: Transaction) =>
        vscode.window.showTextDocument(TransactionDocuments.uri(t, 'detail'), {
            preview: true,
            viewColumn: vscode.ViewColumn.Beside
        })
    const replay = async (t: Transaction) => {
        if (t.scheme === 'connect' || t.frames.length || t.status === 101 || t.requestBinary)
            throw new Error(vscode.l10n.t('Only HTTP requests with text bodies can be replayed'))
        return vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t('Replaying {0} {1}', t.method, t.path)
            },
            () =>
                client!.compose({
                    url: t.url,
                    method: t.method,
                    headers: t.requestHeaders,
                    body: t.requestBody,
                    replayOf: t.id
                })
        )
    }
    const compose = async (request: ComposeRequest) =>
        vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t('Sending {0} {1}', request.method, request.url)
            },
            () => client!.compose(applyOobToken(client!.mergeSessionHeaders(request), oob.url))
        )
    /** Hosts whose every captured request is in `ids`; they vanish when those are deleted. */
    const clearedHosts = (ids: string[]) => {
        const totals = new Map<string, number>()
        for (const t of client!.transactions.values()) {
            const host = t.host.toLowerCase()
            totals.set(host, (totals.get(host) ?? 0) + 1)
        }
        const removed = new Map<string, number>()
        for (const id of ids) {
            const host = client!.transactions.get(id)?.host.toLowerCase()
            if (host) removed.set(host, (removed.get(host) ?? 0) + 1)
        }
        return [...removed]
            .filter(([host, count]) => count >= (totals.get(host) ?? 0))
            .map(([host]) => host)
    }
    /** A captured host that no longer exists takes its exact target pin with it. */
    const pruneTargets = async (hosts: string[]) => {
        if (!hosts.length) return
        const gone = new Set(hosts)
        const targets = preferences.get<string[]>('targets', [])
        const next = targets.filter((token) => !gone.has(token.toLowerCase()))
        if (next.length !== targets.length) await preferences.update('targets', next)
    }
    const clearAllTraffic = async () => {
        const gone = [
            ...new Set([...client!.transactions.values()].map((t) => t.host.toLowerCase()))
        ]
        await client!.clear()
        await pruneTargets(gone)
    }
    /** Write the given transactions (or all) to a HAR file chosen by the user. */
    const exportHar = async (selected: Transaction[]) => {
        const items = selected.filter(
            (t) => t.state !== 'pending' && t.scheme !== 'connect' && t.status !== 101
        )
        if (!items.length) throw new Error(vscode.l10n.t('Nothing to export'))
        const target = await vscode.window.showSaveDialog({
            title: vscode.l10n.t('Export HAR'),
            defaultUri: vscode.Uri.joinPath(
                vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(homedir()),
                'tapline-session.har'
            ),
            filters: { 'HTTP Archive': ['har'] }
        })
        if (!target) return
        await writeFile(
            target.fsPath,
            JSON.stringify(toHAR(items.sort((a, b) => a.sequence - b.sequence)), null, 2)
        )
        void vscode.window.setStatusBarMessage(
            vscode.l10n.t('Exported {0} requests', items.length),
            3000
        )
    }
    const compare = async (ids: string[]) => {
        if (ids.length !== 2 || ids[0] === ids[1])
            throw new Error(vscode.l10n.t('Select exactly two requests to compare.'))
        const [left, right] = ids.map(byId).sort((a, b) => a.sequence - b.sequence)
        await comparisons.compare(left, right)
    }
    const compareOriginal = async (id: string) => {
        const t = byId(id)
        if (!t.replayOf || !client!.transactions.has(t.replayOf))
            throw new Error(vscode.l10n.t('The original request is no longer available.'))
        await comparisons.compare(byId(t.replayOf), t)
    }
    const editNote = async (id: string) => {
        const t = byId(id)
        const note = await vscode.window.showInputBox({
            title: vscode.l10n.t('Request Note'),
            prompt: vscode.l10n.t('Add a note for this session. Leave empty to remove it.'),
            value: t.note ?? '',
            validateInput: (value) =>
                value.length > 2000
                    ? vscode.l10n.t('Notes must be at most 2000 characters.')
                    : undefined
        })
        if (note !== undefined) await client!.call('annotate', { transaction: id, note })
    }
    /** Apply one highlight colour to every selected request; null clears it. */
    const highlight = async (ids: string[], color: HighlightColor | null) => {
        await Promise.all(ids.map((id) => client!.call('annotate', { transaction: id, color })))
    }
    /**
     * Hand the selection to the MCP endpoint as one ordered flow. MCP is pull-only, so
     * the group is stored for `get_context`; the notification offers the prompt to paste.
     */
    const sendContext = async (ids: string[]) => {
        const context = await client!.call('context', { ids })
        const copy = vscode.l10n.t('Copy request for the AI client')
        const choice = await vscode.window.showInformationMessage(
            vscode.l10n.t('{0} requests grouped as {1} for MCP.', context.ids.length, context.name),
            copy
        )
        if (choice === copy)
            await vscode.env.clipboard.writeText(
                `Use the Tapline MCP tool get_context with id "${context.id}". ` +
                    `Those ${context.ids.length} captured requests are one ordered flow; analyse them as a sequence.`
            )
    }
    const copyResponse = async (id: string) => {
        const t = byId(id)
        await vscode.env.clipboard.writeText(t.responseBody)
        const copied = t.responseBinary
            ? vscode.l10n.t('Response body copied as Base64')
            : vscode.l10n.t('Response body copied')
        void vscode.window.setStatusBarMessage(
            copied +
                (t.truncated || t.state === 'pending'
                    ? ' · ' + vscode.l10n.t('Capture may be incomplete')
                    : ''),
            3000
        )
    }
    const actions: PanelActions = {
        compareOriginal,
        editNote,
        copyResponse,
        compare,
        copyCurl: async (ids) => {
            await vscode.env.clipboard.writeText(ids.map((id) => toCurl(byId(id))).join('\n\n'))
            void vscode.window.showInformationMessage(vscode.l10n.t('cURL command copied'))
        },
        sendContext,
        replay: (id) => replay(byId(id)),
        compose,
        fuzz: (request, options) => client!.compose(request, options),
        openText: async (id) => void (await openText(byId(id))),
        openBody: async (id, side) =>
            void (await vscode.window.showTextDocument(
                TransactionDocuments.uri(byId(id), `${side}-body`),
                { preview: true, viewColumn: vscode.ViewColumn.Beside }
            )),
        delete: async (ids) => {
            const selected = [...new Set(ids)].filter((id) => client!.transactions.has(id))
            if (!selected.length) return
            const confirm = vscode.l10n.t('Delete')
            const choice = await vscode.window.showWarningMessage(
                vscode.l10n.t('Delete {0} captured request(s)?', selected.length),
                {
                    modal: true,
                    detail: vscode.l10n.t(
                        'This removes the selected capture records and cannot be undone.'
                    )
                },
                confirm
            )
            if (choice !== confirm) return
            const gone = clearedHosts(selected)
            await client!.delete(selected)
            await pruneTargets(gone)
        },
        exportHar: (ids) => exportHar(ids.map(byId)),
        saveRules: (rules) => client!.saveRules(rules),
        saveSessions: (sessions) => client!.setSessions(sessions),
        resume: (id, edit) => client!.resume(id, edit),
        abort: (id) => client!.abort(id),
        composeWithSession: (session, request) => client!.composeWithSession(session, request)
    }
    const panel = new TrafficPanel(context, client, actions)
    context.subscriptions.push(
        view.view.onDidChangeSelection((event) => {
            if (!event.selection.length) panel.clearHost()
        }),
        preferences.onDidChange((change) => {
            if (
                change.affectsConfiguration('tapline.oob.enabled') &&
                !preferences.get<boolean>('oob.enabled', false)
            )
                oob.stop()
        })
    )
    const settingsPanel = new SettingsPanel(context, client)
    const wordlistsPanel = new WordlistsPanel(context)
    const status = vscode.window.createStatusBarItem(
        'tapline.status',
        vscode.StatusBarAlignment.Left,
        50
    )
    status.name = 'Tapline'
    status.command = 'tapline.status'
    context.subscriptions.push(
        client,
        view,
        documents,
        comparisons,
        environment,
        certificate,
        protos,
        panel,
        settingsPanel,
        wordlistsPanel,
        { dispose: () => oob.stop() },
        status
    )

    let starting: Promise<boolean> | undefined
    const sync = () => {
        void vscode.commands.executeCommand('setContext', 'tapline.running', client!.running)
        void vscode.commands.executeCommand('setContext', 'tapline.isCapturing', client!.running)
        void vscode.commands.executeCommand(
            'setContext',
            'tapline.hasTraffic',
            client!.transactions.size > 0
        )
        void vscode.commands.executeCommand('setContext', 'tapline.starting', !!starting)
        void vscode.commands.executeCommand(
            'setContext',
            'tapline.intercepting',
            !!client!.state.intercepting
        )
        if (starting) {
            status.text = '$(loading~spin) Tapline'
            status.tooltip = vscode.l10n.t('Starting Tapline capture…')
        } else if (!client!.connected) {
            status.text = '$(circle-slash) Tapline'
            status.tooltip = vscode.l10n.t('Tapline capture agent is not connected')
        } else if (!client!.running) {
            status.text = '$(circle-outline) Tapline'
            status.tooltip = vscode.l10n.t('Capture stopped · click to start')
        } else if (!client!.recording) {
            status.text = `$(debug-pause) Tapline ${client!.port}`
            status.tooltip = vscode.l10n.t('Capturing on port {0}, recording paused', client!.port)
        } else {
            status.text = `$(broadcast) Tapline ${client!.port}`
            status.tooltip = vscode.l10n.t(
                'Capturing on port {0} · {1} requests',
                client!.port,
                client!.transactions.size
            )
        }
        status.show()
    }
    context.subscriptions.push(client.onEvent(sync))
    sync()

    const failure = (error: unknown) =>
        vscode.window.showErrorMessage(
            vscode.l10n.t('Tapline: {0}', error instanceof Error ? error.message : String(error))
        )
    const guarded =
        (fn: (...args: any[]) => unknown | Promise<unknown>) =>
        async (...args: any[]) => {
            try {
                await fn(...args)
            } catch (error) {
                void failure(error)
            }
        }
    const one = (node?: TrafficNode | { id?: string }): Transaction | undefined => {
        if (
            node &&
            'id' in node &&
            typeof node.id === 'string' &&
            client!.transactions.has(node.id)
        ) {
            return client!.transactions.get(node.id)
        }
        const selected = view.selected(node as TrafficNode)
        return selected[0]
    }
    const command = (name: string, fn: (...args: any[]) => unknown) =>
        context.subscriptions.push(vscode.commands.registerCommand(name, guarded(fn)))

    const started = async () => {
        const choice = await vscode.window.showInformationMessage(
            vscode.l10n.t(
                'Tapline is capturing on 127.0.0.1:{0}. New terminals and debug sessions are routed through it automatically.',
                client!.port
            ),
            vscode.l10n.t('New Captured Terminal'),
            vscode.l10n.t('Copy Proxy Environment')
        )
        if (choice === vscode.l10n.t('New Captured Terminal'))
            await vscode.commands.executeCommand('tapline.openTerminal')
        else if (choice === vscode.l10n.t('Copy Proxy Environment'))
            await environment.copyEnvironment()
    }
    /** Start capture once the OS trusts the root CA; resolves `false` when it did not start. */
    const startCapture = (modal = true): Promise<boolean> => {
        if (starting) return starting
        starting = Promise.resolve(
            vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('Starting Tapline capture…')
                },
                async () => {
                    try {
                        if (!(await certificate.ensureTrusted(modal))) return false
                        await client!.start()
                        return true
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error)
                        client!.output.error(`Could not start capture: ${message}`)
                        // A dismissed/ignored notification must not keep Start disabled.
                        void vscode.window
                            .showErrorMessage(
                                vscode.l10n.t('Tapline could not start capture: {0}', message),
                                vscode.l10n.t('Show Logs'),
                                ...(/port/i.test(message) ? [vscode.l10n.t('Change Port')] : [])
                            )
                            .then((choice) => {
                                if (choice === vscode.l10n.t('Show Logs')) client!.output.show()
                                else if (choice === vscode.l10n.t('Change Port'))
                                    void vscode.commands.executeCommand('tapline.settings')
                            })
                        return false
                    }
                }
            )
        ).finally(() => {
            starting = undefined
            sync()
        })
        sync()
        return starting
    }
    command('tapline.start', async () => {
        if (starting) return
        if (await startCapture()) void started()
    })
    command('tapline.stop', async () => {
        await client!.stop()
        void vscode.window.showInformationMessage(
            vscode.l10n.t(
                'Tapline capture stopped. Terminals opened from now on use the normal network.'
            )
        )
    })
    command('tapline.startIntercepting', () => client!.setIntercepting(true))
    command('tapline.stopIntercepting', () => client!.setIntercepting(false))
    command('tapline.clear', clearAllTraffic)
    command('tapline.status', async () => {
        const running = client!.running
        const picks: (vscode.QuickPickItem & { run: () => unknown })[] = [
            running
                ? {
                      label: `$(debug-stop) ${vscode.l10n.t('Stop Capture')}`,
                      run: () => client!.stop()
                  }
                : {
                      label: `$(play) ${vscode.l10n.t('Start Capture')}`,
                      run: () => startCapture()
                  },
            ...(running
                ? [
                      {
                          label: client!.recording
                              ? `$(debug-pause) ${vscode.l10n.t('Pause Recording')}`
                              : `$(record) ${vscode.l10n.t('Resume Recording')}`,
                          run: () => client!.setRecording(!client!.recording)
                      },
                      {
                          label: `$(terminal) ${vscode.l10n.t('New Captured Terminal')}`,
                          run: () => vscode.commands.executeCommand('tapline.openTerminal')
                      }
                  ]
                : []),
            {
                label: `$(list-flat) ${vscode.l10n.t('Show Traffic')}`,
                run: () => vscode.commands.executeCommand('tapline.traffic.focus')
            },
            certificate.status === 'trusted'
                ? {
                      label: `$(shield) ${vscode.l10n.t('Uninstall Root Certificate')}`,
                      description: certificate.describe(),
                      run: () => certificate.uninstall()
                  }
                : {
                      label: `$(shield) ${vscode.l10n.t('Install Root Certificate')}`,
                      description: certificate.describe(),
                      run: () => certificate.trust()
                  },
            { label: `$(output) ${vscode.l10n.t('Show Logs')}`, run: () => client!.output.show() }
        ]
        const pick = await vscode.window.showQuickPick(picks, { title: 'Tapline' })
        await pick?.run()
    })
    command('tapline.open', (node?: TrafficNode) => {
        if (node?.kind === 'sessionEntry') {
            if (client!.transactions.has(node.transactionId)) panel.focus(node.transactionId)
            return
        }
        const t = one(node)
        if (t) panel.focus(t.id)
    })
    command('tapline.openHost', (node?: TrafficNode) => {
        if (node?.kind === 'host') panel.showHost(node.host)
    })
    for (const [name, action] of Object.entries({
        compareOriginal,
        editNote,
        copyResponse
    }))
        command(`tapline.${name}`, async (context?: { id?: string }) => {
            const id = context?.id ?? one()?.id
            if (id) await action(id)
        })
    // One command per colour, from the highlight submenu of the request context menu.
    for (const color of highlightColors)
        command(`tapline.highlight.${color}`, (context?: { ids?: string[] }) =>
            highlight(context?.ids ?? [], color)
        )
    command('tapline.clearHighlight', (context?: { ids?: string[] }) =>
        highlight(context?.ids ?? [], null)
    )
    command('tapline.sendContext', async (context?: { ids?: string[] }) => {
        if (context?.ids?.length) await sendContext(context.ids)
    })
    command('tapline.compare', async (context?: { ids?: string[] }) => {
        if (Array.isArray(context?.ids)) return compare(context.ids)
        const picks = [...client!.transactions.values()]
            .sort((a, b) => b.sequence - a.sequence)
            .map((t) => ({ label: `#${t.sequence} ${t.method} ${t.url}`, id: t.id }))
        const selected = await vscode.window.showQuickPick(picks, {
            canPickMany: true,
            title: vscode.l10n.t('Compare Requests'),
            placeHolder: vscode.l10n.t('Select exactly two requests to compare.')
        })
        if (selected) await compare(selected.map((p) => p.id))
    })
    command('tapline.openText', async (node?: TrafficNode) => {
        const t = one(node)
        if (t) await openText(t)
    })
    command('tapline.openRequestBody', async (node?: TrafficNode) => {
        const t = one(node)
        if (t)
            await vscode.window.showTextDocument(TransactionDocuments.uri(t, 'request-body'), {
                preview: true
            })
    })
    command('tapline.openResponseBody', async (node?: TrafficNode) => {
        const t = one(node)
        if (t)
            await vscode.window.showTextDocument(TransactionDocuments.uri(t, 'response-body'), {
                preview: true
            })
    })
    command('tapline.copyCurl', async (node?: TrafficNode) => {
        const t = one(node)
        if (!t) return
        await vscode.env.clipboard.writeText(toCurl(t))
        void vscode.window.showInformationMessage(vscode.l10n.t('cURL command copied'))
    })
    command('tapline.copyUrl', async (node?: TrafficNode) => {
        const t = one(node)
        if (t) await vscode.env.clipboard.writeText(t.url)
    })
    command('tapline.replay', async (node?: TrafficNode) => {
        if (node?.kind === 'session') {
            const session = client!.sessions().find((s) => s.id === node.id)
            const origin = session?.requestOriginalId
                ? client!.transactions.get(session.requestOriginalId)
                : undefined
            if (
                session &&
                origin &&
                origin.scheme !== 'connect' &&
                !origin.frames.length &&
                origin.status !== 101 &&
                !origin.requestBinary
            ) {
                const sent = await client!.composeWithSession(session, {
                    url: origin.url,
                    method: origin.method,
                    headers: origin.requestHeaders,
                    body: origin.requestBody,
                    replayOf: origin.id
                })
                panel.focus(sent.id)
                return
            }
        }
        const t = one(node)
        if (t) panel.focus((await replay(t)).id)
    })
    // No context menu entry: re-analysis runs from the Command Palette on the current row.
    command('tapline.retryAnalysis', (context?: { id?: string }) =>
        panel.retryAnalysis(context?.id)
    )
    command('tapline.openSequence', () => panel.show())
    command('tapline.delete', async (node?: TrafficNode | { id?: string; ids?: string[] }) => {
        const ids =
            node && 'kind' in node
                ? view.selected(node).map((t) => t.id)
                : node && 'ids' in node && Array.isArray(node.ids) && node.ids.length
                  ? node.ids
                  : node && 'id' in node && typeof node.id === 'string'
                    ? [node.id]
                    : view.selected().map((t) => t.id)
        await actions.delete(ids)
    })
    command('tapline.exportHar', (node?: TrafficNode) =>
        exportHar(node ? view.selected(node) : [...client!.transactions.values()])
    )
    command('tapline.setTarget', async (node?: TrafficNode) => {
        if (node?.kind !== 'host') return
        const targets = preferences.get<string[]>('targets', [])
        if (!targets.includes(node.host))
            await preferences.update('targets', [...targets, node.host])
    })
    command('tapline.unsetTarget', async (node?: TrafficNode) => {
        const token = node?.kind === 'host' ? node.host : undefined
        if (!token) return
        const targets = preferences
            .get<string[]>('targets', [])
            .filter((value) => value.toLowerCase() !== token.toLowerCase())
        await preferences.update('targets', targets)
    })
    command('tapline.unsetAllTargets', () => preferences.update('targets', []))
    // Session clearing only drops session data (definitions plus entries sent
    // to Sessions); captured requests are independent and never touched here.
    const dropAllSessions = async () => {
        await client!.clearSessionEntries()
        await client!.setSessions(clearAllSessions())
        view.refresh()
    }
    const dropHostSessions = async (host: string) => {
        await client!.clearSessionEntriesForHost(host)
        await client!.setSessions(clearHostSessions(client!.sessions(), host))
        view.refresh()
    }
    const dropSingleSession = async (node?: TrafficNode) => {
        const target = view.nodeForCommand(node)
        if (!target) return
        if (target.kind === 'sessionEntry') await client!.removeSessionEntry(target.id)
        else if (target.kind === 'session')
            await client!.setSessions(clearSession(client!.sessions(), target.id))
        else return
        view.refresh()
    }
    // Hosts section: these delete captured traffic, like `tapline.clear`.
    command('tapline.clearCapturedHosts', clearAllTraffic)
    command('tapline.clearCapturedHost', async (node?: TrafficNode) => {
        const target = view.nodeForCommand(node)
        if (target?.kind !== 'host') return
        await actions.delete(view.forHost(target.host).map((t) => t.id))
    })
    // Sessions section: session data only, captured requests survive.
    command('tapline.clearAllSessions', dropAllSessions)
    command('tapline.clearCapturedSessions', dropAllSessions)
    command('tapline.clearHostSessions', async (node?: TrafficNode) => {
        const target = view.nodeForCommand(node)
        if (!target || (target.kind !== 'sessionHost' && target.kind !== 'host')) return
        await dropHostSessions(target.host)
    })
    command('tapline.clearSingleSession', dropSingleSession)
    command('tapline.clearCapturedSession', dropSingleSession)
    command('tapline.session.rename', async (node?: TrafficNode) => {
        const target = view.nodeForCommand(node)
        if (!target || target.kind !== 'session') return
        const session = client!.sessions().find((s) => s.id === target.id)
        if (!session) return
        const newName = await vscode.window.showInputBox({
            title: vscode.l10n.t('Rename session'),
            value: session.name
        })
        if (!newName || !newName.trim()) return
        await panel.renameSession(target.id, newName.trim())
    })
    command('tapline.session.delete', async (node?: TrafficNode) => {
        const target = view.nodeForCommand(node)
        if (!target || target.kind !== 'session') return
        await panel.deleteSession(target.id)
    })
    command('tapline.compose', (node?: TrafficNode) => {
        const t = one(node)
        panel.showPane('composer', t && t.scheme !== 'connect' ? composeDraft(t) : undefined)
    })
    command('tapline.createAuthMatrix', async (node?: TrafficNode) => {
        const t = one(node)
        if (t) await panel.openAuthMatrix(t.id)
    })
    command('tapline.sendToAuthorizer', async (node?: TrafficNode) => {
        const t = one(node)
        if (t) await panel.openAuthorizer(t.id)
    })
    command('tapline.sendToSessions', async (node?: TrafficNode | { ids?: string[] }) => {
        const ids =
            node && 'ids' in node && Array.isArray(node.ids) && node.ids.length
                ? node.ids
                : view.selected(node as TrafficNode).map((t) => t.id)
        let last
        for (const id of ids) {
            const t = client!.transactions.get(id)
            if (t) last = await client!.sendToSessions(t)
        }
        if (last)
            await view.view.reveal?.(
                { kind: 'sessionEntry', ...last },
                { expand: true, focus: false }
            )
    })
    command('tapline.sendToFuzzer', (node?: TrafficNode) => {
        const t = one(node)
        if (!t || t.scheme === 'connect' || t.requestBinary || t.frames.length || t.status === 101)
            throw new Error(vscode.l10n.t('Only HTTP requests with text bodies can be fuzzed'))
        panel.showFuzzer(composeDraft(t))
    })
    command('tapline.securityTestBypass403', (node?: TrafficNode) =>
        runSecurityTest(node, 'security::bypass403')
    )
    command('tapline.securityTestWaf', (node?: TrafficNode) =>
        runSecurityTest(node, 'security::waf')
    )
    command('tapline.securityTestJwt', (node?: TrafficNode) => runSecurityTest(node, 'jwt'))
    command('tapline.securityTestOauth2', (node?: TrafficNode) =>
        runSecurityTest(node, 'oauth2_oidc')
    )
    command('tapline.securityTestSaml', (node?: TrafficNode) => runSecurityTest(node, 'saml'))
    command('tapline.securityTestWsfed', (node?: TrafficNode) => runSecurityTest(node, 'wsfed'))
    command('tapline.securityTestCas', (node?: TrafficNode) => runSecurityTest(node, 'cas'))
    command('tapline.securityTestChain', (node?: TrafficNode) => runSecurityTest(node, 'chain'))
    command('tapline.securityCommon', (node?: TrafficNode) => runSecurityTest(node, 'common'))
    command('tapline.securityTestCookie', (node?: TrafficNode) => runSecurityTest(node, 'cookie'))
    command('tapline.settings', (draft?: ComposeDraft) => settingsPanel.show(draft))
    command('tapline.wordlists', () => wordlistsPanel.show())
    command('tapline.rules', () => panel.showPane('rules'))
    command('tapline.stats', () => panel.showPane('stats'))
    command('tapline.project.create', async () => {
        const name = await vscode.window.showInputBox({
            title: vscode.l10n.t('New project name'),
            prompt: vscode.l10n.t('Enter a name for the project')
        })
        if (!name || !name.trim()) return
        await panel.createProject(name.trim())
        await refreshProjects()
    })

    const refreshProjects = async () => {
        const { projects, activeId } = await listProjects(context)
        view.setProjects(
            projects.map((p) => ({ id: p.id, name: p.name, active: p.id === activeId }))
        )
    }

    /** The selected project node when the command was invoked from the tree, else undefined. */
    const asProject = (
        node?: TrafficNode
    ): { kind: 'project'; id: string; name: string } | undefined =>
        node?.kind === 'project'
            ? (node as { kind: 'project'; id: string; name: string })
            : undefined
    const projectNodeId = (node?: TrafficNode) => asProject(node)?.id

    command('tapline.project.load', async (node?: TrafficNode) => {
        const id = projectNodeId(node)
        if (!id) {
            const { projects } = await listProjects(context)
            if (!projects.length) {
                void vscode.window.showInformationMessage(vscode.l10n.t('No projects'))
                return
            }
            const picks = projects.map((p) => ({
                label: p.name,
                description: p.id,
                id: p.id
            }))
            const pick = await vscode.window.showQuickPick(picks, {
                title: vscode.l10n.t('Load project')
            })
            if (!pick) return
            // pick.id may be undefined when the picker returns a label-only item; fall back to label match.
            const chosen = pick.id ?? projects.find((p) => p.name === pick.label)?.id
            if (!chosen) return
            await panel.loadProject(chosen)
            await refreshProjects()
            return
        }
        await panel.loadProject(id)
        await refreshProjects()
    })
    command('tapline.project.rename', async (node?: TrafficNode) => {
        const id = projectNodeId(node)
        if (!id) {
            const { projects } = await listProjects(context)
            if (!projects.length) {
                void vscode.window.showInformationMessage(vscode.l10n.t('No projects'))
                return
            }
            const picks = projects.map((p) => ({
                label: p.name,
                description: p.id,
                id: p.id
            }))
            const pick = await vscode.window.showQuickPick(picks, {
                title: vscode.l10n.t('Rename project')
            })
            if (!pick) return
            const chosen = pick.id ?? projects.find((p) => p.name === pick.label)?.id
            if (!chosen) return
            const newName = await vscode.window.showInputBox({
                title: vscode.l10n.t('New project name'),
                value: pick.label
            })
            if (!newName || !newName.trim()) return
            await panel.renameProject(chosen, newName.trim())
            await refreshProjects()
            return
        }
        const newName = await vscode.window.showInputBox({
            title: vscode.l10n.t('New project name'),
            value: asProject(node)!.name
        })
        if (!newName || !newName.trim()) return
        await panel.renameProject(id, newName.trim())
        await refreshProjects()
    })
    command('tapline.project.delete', async (node?: TrafficNode) => {
        const id = projectNodeId(node)
        if (!id) {
            const { projects } = await listProjects(context)
            if (!projects.length) {
                void vscode.window.showInformationMessage(vscode.l10n.t('No projects'))
                return
            }
            const picks = projects.map((p) => ({
                label: p.name,
                description: p.id,
                id: p.id
            }))
            const pick = await vscode.window.showQuickPick(picks, {
                title: vscode.l10n.t('Delete project')
            })
            if (!pick) return
            const chosen = pick.id ?? projects.find((p) => p.name === pick.label)?.id
            if (!chosen) return
            const confirmed = await vscode.window.showWarningMessage(
                vscode.l10n.t('Delete project "{0}"? This cannot be undone.', chosen),
                { modal: true },
                vscode.l10n.t('Delete'),
                vscode.l10n.t('Cancel')
            )
            if (confirmed !== vscode.l10n.t('Delete')) return
            await panel.deleteProject(chosen)
            await refreshProjects()
            return
        }
        const confirmed = await vscode.window.showWarningMessage(
            vscode.l10n.t('Delete project "{0}"? This cannot be undone.', asProject(node)!.name),
            { modal: true },
            vscode.l10n.t('Delete'),
            vscode.l10n.t('Cancel')
        )
        if (confirmed !== vscode.l10n.t('Delete')) return
        await panel.deleteProject(id)
        await refreshProjects()
    })
    command('tapline.project.save', async () => {
        if (!panel) return
        await panel.saveProject()
        await refreshProjects()
    })
    command('tapline.addBreakpoint', async (node?: TrafficNode) => {
        const t = one(node)
        const url = t ? new URL(t.url) : undefined
        const pattern = url ? `${url.origin}${url.pathname}` : ''
        const rules = client!.rules()
        await client!.saveRules([
            ...rules,
            {
                id: `bp${Date.now().toString(36)}`,
                enabled: true,
                kind: 'breakpoint',
                url: pattern,
                request: true,
                response: true
            }
        ])
        panel.showPane('rules')
    })
    command('tapline.copyEnvironment', () => environment.copyEnvironment())
    command('tapline.openTerminal', async () => {
        if (!client!.running && !(await startCapture())) return
        await environment.openTerminal()
    })
    command('tapline.openBrowser', async () => {
        if (!client!.running && !(await startCapture())) return
        await capturedBrowser.open()
    })
    command('tapline.installCertificate', () => certificate.install())
    command('tapline.trustCertificate', () => certificate.trust())
    command('tapline.uninstallCertificate', () => certificate.uninstall())
    command('tapline.checkCertificate', async () => {
        await certificate.check()
        void vscode.window.showInformationMessage(`Tapline: ${certificate.describe()}`)
    })
    command('tapline.copyCertificatePath', async () => {
        if (!client!.connected) await client!.connect()
        await vscode.env.clipboard.writeText(client!.certificatePath)
        void vscode.window.setStatusBarMessage(vscode.l10n.t('Root certificate path copied'), 2000)
    })
    command('tapline.revealCertificate', async () => {
        if (!client!.connected) await client!.connect()
        await vscode.commands.executeCommand(
            'revealFileInOS',
            vscode.Uri.file(client!.certificatePath)
        )
    })
    command('tapline.showLogs', () => client!.output.show())
    command('tapline.configureMcp', () => configureMcp(client!))

    // Connect lazily so a broken core never blocks activation; autoStart opts in.
    void protos
        .refresh()
        .catch((error) => client!.output.warn(String(error)))
        .then(() => client!.connect())
        .then(() => certificate.check().catch((error) => client!.output.warn(String(error))))
        .then(() =>
            preferences.get<boolean>('autoStart', false) ? startCapture(false) : undefined
        )
        .then(() =>
            preferences.get<boolean>('oob.enabled', false) &&
            preferences.get<boolean>('oob.autoStart', false)
                ? oob.start().catch((error) => client!.output.warn(String(error)))
                : undefined
        )
        .catch((error) => client!.output.error(String(error)))

    const runSecurityTest = (node?: TrafficNode, module: SecurityModule = 'common') => {
        const t = one(node)
        if (!t || t.scheme === 'connect' || t.requestBinary || t.frames.length || t.status === 101)
            throw new Error(vscode.l10n.t('Only HTTP requests with text bodies can be tested'))
        panel.showFuzzer(composeDraft(t))
        panel.runSecurityTest(
            {
                url: t.url,
                method: t.method,
                headers: t.requestHeaders,
                body: t.requestBody,
                replayOf: t.id
            },
            module
        )
    }

    return { client, setVSCodeProxy: (enabled) => updateVSCodeProxy(client!, enabled) }
}

export async function deactivate() {
    oob.stop()
    if (client)
        await synchronizeVSCodeProxy(client, true).catch((error) =>
            client?.output.warn(String(error))
        )
    // Closing the socket lets the shared agent stop sing-box once no window remains.
    client?.dispose()
    client = undefined
}
