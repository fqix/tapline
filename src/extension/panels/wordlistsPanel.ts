import * as vscode from 'vscode'
import { randomBytes } from 'node:crypto'
import { preferences } from '../preferences'
import { DEFAULT_WORDLISTS } from '../../shared/defaultWordlists'
import type { HostMessage, PanelMessage, WordlistDir } from '../../webview/types/messages'

/** Storage key for overrides of built-in wordlists (path -> words). Kept out of the
 *  preference schema so it is not exposed as a user setting in the Settings tab. */
/** Storage key for overrides of built-in wordlists (path -> words). Also read by the fuzzer. */
export const OVERRIDES_KEY = 'wordlistOverrides'
/** Preference key storing custom wordlists (used by the fuzzer and Settings too). */
const CUSTOM_KEY = 'wordlists'

/** One wordlist's resolved payloads: override wins, then custom, then the built-in default. */
function resolveWords(
    path: string,
    overrides: Record<string, string[]>,
    custom: Map<string, string[]>
): string[] {
    if (overrides[path]) return overrides[path]
    const customWords = custom.get(path)
    if (customWords) return customWords
    const builtin = DEFAULT_WORDLISTS.find((w) => w.path === path)
    return builtin ? builtin.words : []
}

/** Directory entries for every built-in and custom wordlist. */
function directory(
    overrides: Record<string, string[]>,
    custom: Map<string, string[]>
): WordlistDir[] {
    const entries: WordlistDir[] = []
    for (const wl of DEFAULT_WORDLISTS) {
        entries.push({
            path: wl.path,
            lines: resolveWords(wl.path, overrides, custom).length,
            builtin: true,
            modified: !!overrides[wl.path]
        })
    }
    for (const [path, words] of custom) {
        entries.push({ path, lines: words.length, builtin: false, modified: false })
    }
    return entries
}

/** The wordlist directory editor, owned as an editor tab (like Settings). */
export class WordlistsPanel implements vscode.Disposable {
    private panel?: vscode.WebviewPanel
    private selected?: string
    private readonly changes = preferences.onDidChange((change) => {
        if (change.affectsConfiguration('tapline.wordlists')) this.refresh()
    })

    constructor(private readonly context: vscode.ExtensionContext) {}

    show() {
        if (this.panel) {
            this.refresh()
            this.panel.reveal()
            return
        }
        const panel = (this.panel = vscode.window.createWebviewPanel(
            'tapline.wordlists.panel',
            `Tapline: ${vscode.l10n.t('Wordlists')}`,
            vscode.ViewColumn.Active,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')]
            }
        ))
        panel.iconPath = new vscode.ThemeIcon('list-tree')
        const messages = panel.webview.onDidReceiveMessage(
            (message: PanelMessage) => void this.receive(message)
        )
        panel.onDidDispose(() => {
            messages.dispose()
            if (this.panel === panel) {
                this.panel = undefined
                this.selected = undefined
            }
        })
        panel.webview.html = this.html(panel.webview)
        this.refresh()
    }

    private async refresh(panel = this.panel) {
        if (!panel) return
        const overrides = this.overrides()
        const customRaw = preferences.get<Array<{ path: string; words: string[] }>>(CUSTOM_KEY, [])
        const custom = new Map(customRaw.map((w) => [w.path, w.words]))
        const lists = directory(overrides, custom)
        const selected = this.selected
        const words = selected ? resolveWords(selected, overrides, custom) : []
        void panel.webview.postMessage({
            type: 'wordlists',
            lists,
            selected,
            words
        })
    }

    private overrides(): Record<string, string[]> {
        const stored = this.context.globalState.get<Record<string, string[]>>(OVERRIDES_KEY)
        return stored ?? {}
    }

    private async setOverrides(next: Record<string, string[]>) {
        await this.context.globalState.update(OVERRIDES_KEY, next)
    }

    private async receive(message: PanelMessage) {
        switch (message.type) {
            case 'ready':
                this.refresh()
                return
            case 'readWordlist': {
                this.selected = message.path
                void this.refresh()
                return
            }
            case 'saveWordlist': {
                try {
                    await this.saveWordlist(message.path, message.words)
                    this.selected = message.path
                    void this.refresh()
                } catch (error) {
                    void vscode.window.showErrorMessage(
                        error instanceof Error ? error.message : String(error)
                    )
                }
                return
            }
            case 'newWordlist': {
                const name = await vscode.window.showInputBox({
                    title: vscode.l10n.t('New custom wordlist name'),
                    prompt: vscode.l10n.t('Enter a name for the new custom wordlist'),
                    value: ''
                })
                if (!name || !name.trim()) return
                const path = `custom/${name.trim().replace(/\s+/g, '-')}.txt`
                const customRaw = preferences.get<Array<{ path: string; words: string[] }>>(
                    CUSTOM_KEY,
                    []
                )
                if (customRaw.some((w) => w.path === path)) {
                    void vscode.window.showErrorMessage(
                        vscode.l10n.t('A wordlist named {0} already exists', name)
                    )
                    return
                }
                const next = [...customRaw, { path, words: [] }]
                await preferences.update(CUSTOM_KEY, next)
                this.selected = path
                void this.refresh()
                return
            }
            case 'deleteWordlist': {
                if (message.path.startsWith('builtin/')) return
                const confirmed = await vscode.window.showWarningMessage(
                    vscode.l10n.t('Delete wordlist "{0}"? This cannot be undone.', message.path),
                    { modal: true },
                    vscode.l10n.t('Delete')
                )
                if (confirmed !== vscode.l10n.t('Delete')) return
                const customRaw = preferences.get<Array<{ path: string; words: string[] }>>(
                    CUSTOM_KEY,
                    []
                )
                const next = customRaw.filter((w) => w.path !== message.path)
                await preferences.update(CUSTOM_KEY, next)
                if (this.selected === message.path) this.selected = undefined
                void this.refresh()
                return
            }
            case 'resetWordlist': {
                if (!message.path.startsWith('builtin/')) return
                const overrides = this.overrides()
                if (!overrides[message.path]) return
                const next = { ...overrides }
                delete next[message.path]
                await this.setOverrides(next)
                void this.refresh()
                return
            }
            case 'resetAllWordlists': {
                const confirmed = await vscode.window.showWarningMessage(
                    vscode.l10n.t(
                        'Reset all wordlists to defaults? This removes all custom wordlists and built-in overrides and cannot be undone.'
                    ),
                    { modal: true },
                    vscode.l10n.t('Reset All')
                )
                if (confirmed !== vscode.l10n.t('Reset All')) return
                await this.setOverrides({})
                await preferences.update(CUSTOM_KEY, [])
                this.selected = undefined
                void this.refresh()
                return
            }
            case 'copy':
                await vscode.env.clipboard.writeText(message.text)
                void vscode.window.setStatusBarMessage(vscode.l10n.t('Copied'), 2000)
                return
        }
    }

    private async saveWordlist(path: string, words: string[]) {
        if (path.startsWith('builtin/')) {
            const overrides = this.overrides()
            const builtin = DEFAULT_WORDLISTS.find((w) => w.path === path)
            const defaultWords = builtin ? builtin.words : []
            // If the edit matches the default, drop the override instead of storing a duplicate.
            if (words.join('\n') === defaultWords.join('\n')) {
                const next = { ...overrides }
                delete next[path]
                await this.setOverrides(next)
            } else {
                const next = { ...overrides, [path]: words }
                await this.setOverrides(next)
            }
            return
        }
        const customRaw = preferences.get<Array<{ path: string; words: string[] }>>(CUSTOM_KEY, [])
        const existing = customRaw.find((w) => w.path === path)
        const next = existing
            ? customRaw.map((w) => (w.path === path ? { ...w, words } : w))
            : [...customRaw, { path, words }]
        await preferences.update(CUSTOM_KEY, next)
    }

    private html(webview: vscode.Webview) {
        const nonce = randomBytes(16).toString('hex')
        const asset = (name: string) =>
            webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', name))
        return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('webview.css')}">
<title>Tapline - ${vscode.l10n.t('Wordlists')}</title>
</head>
<body data-view="wordlists">
<div id="root"></div>
<script nonce="${nonce}">window.__strings = ${JSON.stringify(wordlistStrings()).replace(/</g, '\\u003c')}</script>
<script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`
    }

    dispose() {
        this.changes.dispose()
        this.panel?.dispose()
    }
}

function wordlistStrings(): Record<string, string> {
    return {
        title: vscode.l10n.t('Wordlists'),
        builtin: vscode.l10n.t('Built-in wordlists'),
        custom: vscode.l10n.t('Custom wordlists'),
        payloads: vscode.l10n.t('{0} payloads'),
        modified: vscode.l10n.t('Modified'),
        select: vscode.l10n.t('Select a wordlist to view or edit its payloads'),
        loading: vscode.l10n.t('Loading payloads…'),
        saved: vscode.l10n.t('Saved.'),
        save: vscode.l10n.t('Save'),
        newCustom: vscode.l10n.t('New Custom Wordlist'),
        reset: vscode.l10n.t('Reset to Defaults'),
        resetAll: vscode.l10n.t('Reset All to Defaults'),
        delete: vscode.l10n.t('Delete'),
        confirmDelete: vscode.l10n.t('Delete wordlist "{0}"? This cannot be undone.'),
        confirmResetAll: vscode.l10n.t(
            'Reset all wordlists to defaults? This removes all custom wordlists and built-in overrides and cannot be undone.'
        ),
        resetAllButton: vscode.l10n.t('Reset All'),
        deleteButton: vscode.l10n.t('Delete')
    }
}
