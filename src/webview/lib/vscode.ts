import type { PanelMessage, PanelState } from '../types/messages'

interface VsCodeApi {
    postMessage(message: PanelMessage): void
    getState(): PanelState | undefined
    setState(state: PanelState): void
}
declare function acquireVsCodeApi(): VsCodeApi

/** The webview's handle to the extension host; acquired once per page load. */
export const vscode = acquireVsCodeApi()

export function saveState(patch: Partial<PanelState>) {
    vscode.setState({ ...vscode.getState(), ...patch })
}

export const state = (): PanelState => vscode.getState() ?? {}

type UiRequest = { resolve: (value: boolean | string | undefined) => void }
const uiPending = new Map<number, UiRequest>()
let uiRequestId = 0

/**
 * Ask the extension host to show a native VS Code dialog (`confirm`, `alert` or
 * `prompt`) and resolve with the user's choice. `window.confirm`/`alert`/`prompt`
 * do not work in VS Code webviews, so this round-trips through the host.
 */
export function uiRequest(
    kind: 'alert' | 'confirm' | 'prompt',
    prompt: string,
    value?: string
): Promise<boolean | string | undefined> {
    const id = ++uiRequestId
    return new Promise((resolve) => {
        uiPending.set(id, { resolve })
        vscode.postMessage({ type: 'uiRequest', id, kind, prompt, value })
    })
}

if (typeof window !== 'undefined') {
    window.addEventListener('message', (event) => {
        const message = event.data as {
            type?: string
            id?: number
            ok?: boolean | string | undefined
        }
        if (message.type !== 'uiResult' || message.id === undefined) return
        const pending = uiPending.get(message.id)
        if (!pending) return
        uiPending.delete(message.id)
        pending.resolve(message.ok)
    })
}
