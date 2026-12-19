import { useEffect, useRef, useState } from 'react'
import { formatHttpVersion, toCurl, type Session, type Transaction } from '../../shared/model'
import { t } from '../lib/i18n'
import { saveState, state, vscode } from '../lib/vscode'
import {
    composeDraft,
    type ComposeDraft,
    type MatrixCell,
    type MatrixSpec
} from '../types/messages'
import { composeRequest } from './Composer'
import { Editor, headersToText, textToHeaders, type EditorValue } from './Editor'
import { Frames, ServerEvents } from './Frames'
import type { HiddenHeadersConfig } from './HiddenHeaders'
import { IconButton } from './IconButton'
import { Matrix } from './Matrix'
import { MessagePane } from './MessagePane'
import { MessageView } from './MessageView'
import { Overview } from './Overview'
import { SplitPane } from './SplitPane'
import { methodClass, methodLabel, StatusBadge } from './StatusBadge'

/** Below this width the request and response panes stack instead of sitting side by side. */
const SIDE_BY_SIDE_MIN = 720

/** Width of an element, tracked with a ResizeObserver. */
function useWidth<T extends HTMLElement>() {
    const ref = useRef<T>(null)
    const [width, setWidth] = useState(0)
    useEffect(() => {
        const element = ref.current
        if (!element) return
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
        observer.observe(element)
        setWidth(element.getBoundingClientRect().width)
        return () => observer.disconnect()
    }, [])
    return [ref, width] as const
}

type Tab = 'overview' | 'request' | 'response' | 'frames' | 'events'

/** Editor for a transaction held at a breakpoint, with Continue / Abort. */
function BreakpointBar({ x }: { x: Transaction }) {
    const phase = x.paused!
    const initial = (): EditorValue => ({
        method: x.method,
        url: x.upstreamUrl ?? x.url,
        status: String(x.status ?? 200),
        headers: headersToText(phase === 'request' ? x.requestHeaders : x.responseHeaders),
        body: phase === 'request' ? x.requestBody : x.responseBody
    })
    const [value, setValue] = useState<EditorValue>(initial)
    const [busy, setBusy] = useState(false)
    // A new hold on the same transaction (response after request) resets the form.
    useEffect(() => {
        setValue(initial())
        setBusy(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [x.id, phase])
    const binary = phase === 'request' ? x.requestBinary : x.responseBinary
    const resume = () => {
        setBusy(true)
        vscode.postMessage({
            type: 'resume',
            id: x.id,
            edit: {
                ...(phase === 'request' ? { method: value.method, url: value.url } : {}),
                ...(phase === 'response' ? { status: Number(value.status) || x.status } : {}),
                headers: textToHeaders(value.headers),
                ...(binary ? {} : { body: value.body })
            }
        })
    }
    return (
        <div className="breakpoint">
            <div className="breakpoint-head">
                <span className="codicon codicon-debug-pause" aria-hidden="true" />
                <strong>{t(phase === 'request' ? 'pausedRequest' : 'pausedResponse')}</strong>
                <span className="spacer" />
                <button type="button" className="button" disabled={busy} onClick={resume}>
                    <span className="codicon codicon-debug-continue" aria-hidden="true" />
                    {t('continue')}
                </button>
                <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                        setBusy(true)
                        vscode.postMessage({ type: 'abort', id: x.id })
                    }}
                >
                    <span className="codicon codicon-debug-stop" aria-hidden="true" />
                    {t('abort')}
                </button>
            </div>
            <Editor phase={phase} value={value} onChange={setValue} bodyDisabled={binary} />
        </div>
    )
}

/** Detail of the selected request: summary strip, tabs and one scrolling page per tab. */
export function Inspector({
    x,
    onFocus,
    onCompose,
    onFuzz,
    sessions,
    matrixResults,
    runMatrix,
    hiddenHeaders,
    onDisableHiddenHeaders,
    onEnableHiddenHeaders
}: {
    x: Transaction
    onFocus(id: string): void
    onCompose(draft: ComposeDraft): void
    onFuzz(draft: ComposeDraft): void
    sessions: Session[]
    matrixResults: MatrixCell[]
    runMatrix(spec: MatrixSpec): void
    hiddenHeaders?: HiddenHeadersConfig
    onDisableHiddenHeaders?(): void
    onEnableHiddenHeaders?(): void
}) {
    const [tab, setTab] = useState<Tab>(() => (state().tab as Tab) ?? 'overview')
    const choose = (next: Tab) => {
        setTab(next)
        saveState({ tab: next })
    }
    const [mode, setMode] = useState<'split' | 'tabs'>(() => state().inspector ?? 'split')
    const toggleMode = () => {
        const next = mode === 'split' ? 'tabs' : 'split'
        setMode(next)
        saveState({ inspector: next })
    }
    const [container, width] = useWidth<HTMLDivElement>()
    const websocket = x.frames.length > 0 || x.status === 101 || x.scheme.startsWith('ws')
    const tabs: Tab[] = [
        'overview',
        'request',
        'response',
        ...(websocket ? (['frames'] as Tab[]) : []),
        ...(x.events ? (['events'] as Tab[]) : [])
    ]
    const active = tabs.includes(tab) ? tab : 'overview'
    const replayable = x.scheme !== 'connect' && !websocket && !x.requestBinary
    const [showMatrix, setShowMatrix] = useState(false)
    useEffect(() => setShowMatrix(false), [x.id])
    return (
        <div className={`inspector mode-${mode}`} ref={container}>
            <header className="inspector-head">
                <StatusBadge x={{ ...x, grpcStatus: x.grpc?.status }} />
                <span className={methodClass(methodLabel({ method: x.method, grpc: !!x.grpc }))}>
                    {methodLabel({ method: x.method, grpc: !!x.grpc })}
                </span>
                {x.httpVersion && (
                    <span className="pane-badge mono muted">
                        {formatHttpVersion(x.httpVersion)}
                    </span>
                )}
                <button
                    type="button"
                    className="title url mono ellipsis"
                    title={x.url}
                    onClick={() => vscode.postMessage({ type: 'copy', text: x.url })}
                >
                    {x.url}
                </button>
                <span className="actions">
                    <IconButton
                        icon="comment"
                        title={t('editNote')}
                        active={!!x.note}
                        onClick={() => vscode.postMessage({ type: 'editNote', id: x.id })}
                    />
                    <IconButton
                        icon="clippy"
                        title={t(x.responseBinary ? 'copyResponseBase64' : 'copyResponse')}
                        onClick={() => vscode.postMessage({ type: 'copyResponse', id: x.id })}
                    />
                    {x.replayOf && (
                        <IconButton
                            icon="diff"
                            title={t('compareOriginal')}
                            onClick={() =>
                                vscode.postMessage({ type: 'compareOriginal', id: x.id })
                            }
                        />
                    )}
                    <IconButton
                        label="cURL"
                        title={t('copyCurl')}
                        onClick={() => vscode.postMessage({ type: 'copy', text: toCurl(x) })}
                    />
                    {replayable && (
                        <IconButton
                            icon="debug-restart"
                            title={t('replay')}
                            onClick={() => vscode.postMessage({ type: 'replay', id: x.id })}
                        />
                    )}
                    {replayable && (
                        <IconButton
                            icon="edit"
                            title={t('editResend')}
                            onClick={() => onCompose(composeDraft(x))}
                        />
                    )}
                    {replayable && (
                        <IconButton
                            icon="comparison"
                            title={t('authMatrix')}
                            active={showMatrix}
                            onClick={() => setShowMatrix((open) => !open)}
                        />
                    )}
                    {replayable && (
                        <IconButton
                            icon="run-all"
                            title={t('fuzz')}
                            onClick={() => onFuzz(composeDraft(x))}
                        />
                    )}
                    <IconButton
                        icon="file-text"
                        title={t('openText')}
                        onClick={() => vscode.postMessage({ type: 'openText', id: x.id })}
                    />
                    <IconButton
                        icon={mode === 'split' ? 'list-flat' : 'split-horizontal'}
                        title={t(mode === 'split' ? 'inspectorTabs' : 'inspectorSplit')}
                        onClick={toggleMode}
                    />
                    <IconButton
                        icon="trash"
                        title={t('delete')}
                        onClick={() => vscode.postMessage({ type: 'delete', ids: [x.id] })}
                    />
                </span>
            </header>
            {showMatrix && replayable && (
                <Matrix
                    request={composeRequest(composeDraft(x))}
                    sessions={sessions}
                    matrixResults={matrixResults}
                    runMatrix={runMatrix}
                    onClose={() => setShowMatrix(false)}
                    host={x.host}
                />
            )}
            {!showMatrix && x.paused && <BreakpointBar x={x} />}
            {!showMatrix && mode === 'split' && (
                <div className="inspector-body split-body">
                    <SplitPane
                        layout={width >= SIDE_BY_SIDE_MIN ? 'side' : 'stacked'}
                        stateKey="inspectorRatio"
                        minimum={0.2}
                        first={
                            <MessagePane
                                key={x.id}
                                x={x}
                                side="request"
                                onFocus={onFocus}
                                hiddenHeaders={hiddenHeaders}
                                onDisableHiddenHeaders={onDisableHiddenHeaders}
                                onEnableHiddenHeaders={onEnableHiddenHeaders}
                            />
                        }
                        second={
                            <MessagePane
                                key={x.id}
                                x={x}
                                side="response"
                                onFocus={onFocus}
                                hiddenHeaders={hiddenHeaders}
                                onDisableHiddenHeaders={onDisableHiddenHeaders}
                                onEnableHiddenHeaders={onEnableHiddenHeaders}
                            />
                        }
                    />
                </div>
            )}
            {!showMatrix && mode === 'tabs' && (
                <nav className="tabs" role="tablist">
                    {tabs.map((name) => (
                        <button
                            key={name}
                            type="button"
                            role="tab"
                            aria-selected={active === name}
                            className={active === name ? 'active' : ''}
                            onClick={() => choose(name)}
                        >
                            {t(name)}
                            {name === 'frames' && (
                                <span className="tab-count">{x.frames.length}</span>
                            )}
                            {name === 'events' && x.events && (
                                <span className="tab-count">{x.events.length}</span>
                            )}
                        </button>
                    ))}
                </nav>
            )}
            {!showMatrix && mode === 'tabs' && (
                <div className="inspector-body">
                    {active === 'overview' && <Overview x={x} onFocus={onFocus} />}
                    {active === 'request' && (
                        <MessageView
                            key={x.id}
                            x={x}
                            side="request"
                            hiddenHeaders={hiddenHeaders}
                            onDisableHiddenHeaders={onDisableHiddenHeaders}
                            onEnableHiddenHeaders={onEnableHiddenHeaders}
                        />
                    )}
                    {active === 'response' && (
                        <MessageView
                            key={x.id}
                            x={x}
                            side="response"
                            hiddenHeaders={hiddenHeaders}
                            onDisableHiddenHeaders={onDisableHiddenHeaders}
                            onEnableHiddenHeaders={onEnableHiddenHeaders}
                        />
                    )}
                    {active === 'frames' && <Frames key={x.id} x={x} />}
                    {active === 'events' && <ServerEvents key={x.id} x={x} />}
                </div>
            )}
        </div>
    )
}
