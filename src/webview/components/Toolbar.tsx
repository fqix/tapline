import { useEffect, useRef, useState } from 'react'
import { isFiltered, quickFilters, type Filters, type Quick } from '../lib/filter'
import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import { highlightColors } from '../../shared/model'
import type { ComposeDraft, Layout, OobState, Pane } from '../types/messages'
import type { HiddenHeadersConfig } from './HiddenHeaders'
import { IconButton } from './IconButton'

const syntax = [
    'status:5xx',
    'method:post',
    'host:api.*',
    'ip:10.0.',
    'path:/v1',
    'type:json',
    'proto:grpc',
    'size>10k',
    'dur>500',
    'body:"text"',
    'header:x-id=1',
    'rule:any',
    'param:ssrf',
    'color:red',
    '-status:2xx'
]

function quickLabel(quick: Quick | 'all'): string {
    switch (quick) {
        case 'all':
            return t('all')
        case 'pending':
            return capitalize(t('pendingShort'))
        case 'error':
            return t('errors')
        case 'json':
            return window.__strings?.quickJson ?? 'JSON'
        case 'js':
            return window.__strings?.quickJs ?? 'JS'
        case 'html':
            return window.__strings?.quickHtml ?? 'HTML'
        case 'ws':
            return window.__strings?.quickWs ?? 'WS'
        case 'target':
            return t('scopeTarget')
        case 'params':
            return 'Params'
        default:
            return quick
    }
}

function capitalize(value: string): string {
    return value.charAt(0).toLocaleUpperCase() + value.slice(1)
}

/** Filter input, quick status chips, host chip, counts, pane buttons and the layout toggle. */
export function Toolbar({
    filters,
    onChange,
    visible,
    total,
    layout,
    onLayout,
    pane,
    onPane,
    rules,
    paused,
    selection,
    onClearSelection,
    oob,
    authDraft,
    intercepting,
    onIntercepting,
    hiddenHeaders,
    onToggleHiddenHeaders,
    running,
    onClearTraffic
}: {
    filters: Filters
    onChange(next: Filters): void
    visible: number
    total: number
    layout: Layout
    onLayout(layout: Layout): void
    pane: Pane
    onPane(pane: Pane): void
    /** Enabled rule count, shown on the rules button. */
    rules: number
    /** Transactions held at breakpoints. */
    paused: number
    selection: string[]
    onClearSelection(): void
    oob?: OobState
    authDraft?: ComposeDraft | null
    /** Whether every request and response is held at a breakpoint. */
    intercepting: boolean
    /** Whether capture is currently running. */
    running: boolean
    onIntercepting(active: boolean): void
    onClearTraffic(): void
    hiddenHeaders: HiddenHeadersConfig
    onToggleHiddenHeaders(): void
}) {
    const [help, setHelp] = useState(false)
    const input = useRef<HTMLInputElement>(null)
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
                input.current?.focus()
                input.current?.select()
                event.preventDefault()
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [])
    return (
        <div className="toolbar" role="toolbar">
            <label className="filter">
                <span className="codicon codicon-filter" aria-hidden="true" />
                <input
                    ref={input}
                    type="text"
                    spellCheck={false}
                    placeholder={t('filterPlaceholder')}
                    value={filters.text}
                    onChange={(e) => onChange({ ...filters, text: e.target.value })}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                            onChange({ ...filters, text: '' })
                            e.currentTarget.blur()
                        }
                    }}
                />
                {filters.text && (
                    <IconButton
                        icon="close"
                        title={t('clearFilters')}
                        onClick={() => onChange({ ...filters, text: '' })}
                    />
                )}
                <IconButton
                    icon="question"
                    title={t('filterHelp')}
                    active={help}
                    onClick={() => setHelp(!help)}
                />
                {help && (
                    <div className="filter-help" onMouseDown={(e) => e.preventDefault()}>
                        <p className="muted">{t('filterHelpText')}</p>
                        <div className="examples">
                            {syntax.map((example) => (
                                <button
                                    key={example}
                                    type="button"
                                    className="mono chip"
                                    onClick={() =>
                                        onChange({
                                            ...filters,
                                            text: `${filters.text.trim()} ${example}`.trim()
                                        })
                                    }
                                >
                                    {example}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </label>
            <span className="toolbar-sep" />
            <div className="chips" role="group" aria-label="Request filters">
                {quickFilters.map((quick) => (
                    <button
                        key={quick}
                        type="button"
                        aria-pressed={
                            quick === 'all'
                                ? filters.quick.length === 0
                                : filters.quick.includes(quick)
                        }
                        aria-label={quick === 'target' ? t('scopeTarget') : undefined}
                        title={quick === 'target' ? t('scopeTarget') : undefined}
                        className={`chip ${quick} ${
                            quick === 'all'
                                ? filters.quick.length === 0
                                : filters.quick.includes(quick)
                                  ? 'active'
                                  : ''
                        }`}
                        onClick={() =>
                            onChange({
                                ...filters,
                                // Picking All or Target leaves the host drill-down so the
                                // chosen scope actually applies to the whole table.
                                ...(quick === 'all' || quick === 'target'
                                    ? { host: undefined, hostTarget: undefined }
                                    : {}),
                                quick:
                                    quick === 'all'
                                        ? []
                                        : quick === 'target' && filters.host
                                          ? [...new Set([...filters.quick, quick])]
                                          : filters.quick.includes(quick)
                                            ? filters.quick.filter((selected) => selected !== quick)
                                            : [...filters.quick, quick]
                            })
                        }
                    >
                        {quick === 'target' ? (
                            <span className="codicon codicon-target" aria-hidden="true" />
                        ) : (
                            quickLabel(quick)
                        )}
                    </button>
                ))}
            </div>
            {filters.host && (
                <span className="chip host active">
                    <span className="codicon codicon-globe" aria-hidden="true" />
                    {filters.host}
                    <IconButton
                        icon="close"
                        title={t('clearFilters')}
                        onClick={() =>
                            onChange({ ...filters, host: undefined, hostTarget: undefined })
                        }
                    />
                </span>
            )}
            <IconButton
                icon={filters.hideTunnels ? 'eye-closed' : 'eye'}
                title={t('hideTunnels')}
                active={filters.hideTunnels}
                onClick={() => onChange({ ...filters, hideTunnels: !filters.hideTunnels })}
            />
            <IconButton
                icon={hiddenHeaders.enabled ? 'eye-closed' : 'eye'}
                title={
                    hiddenHeaders.enabled
                        ? t('hiddenHeadersToggleActive')
                        : t('hiddenHeadersToggle')
                }
                active={hiddenHeaders.enabled}
                onClick={onToggleHiddenHeaders}
            />
            <span className="count muted">
                {isFiltered(filters) ? t('rowsCount', visible, total) : total}
            </span>
            {selection.length > 1 && (
                <span className="chip active selection">
                    {t('selectedCount', selection.length)}
                    {selection.length === 2 && (
                        <IconButton
                            icon="diff"
                            title={t('compare')}
                            onClick={() => vscode.postMessage({ type: 'compare', ids: selection })}
                        />
                    )}
                    <IconButton
                        icon="terminal"
                        title={t('copyCurl')}
                        onClick={() => vscode.postMessage({ type: 'copyCurl', ids: selection })}
                    />
                    <IconButton
                        icon="export"
                        title={t('exportHar')}
                        onClick={() => vscode.postMessage({ type: 'exportHar', ids: selection })}
                    />
                    <IconButton
                        icon="plug"
                        title={t('sendContext')}
                        onClick={() => vscode.postMessage({ type: 'sendContext', ids: selection })}
                    />
                    <span className="selection-divider" />
                    <span className="selection-label">{t('highlight')}</span>
                    {highlightColors.map((color) => (
                        <button
                            key={color}
                            type="button"
                            className="color-chip"
                            style={{ backgroundColor: `var(--vscode-${color})` }}
                            title={t(`highlight${color.charAt(0).toUpperCase() + color.slice(1)}`)}
                            onClick={() =>
                                vscode.postMessage({ type: 'setColor', ids: selection, color })
                            }
                        />
                    ))}
                    <button
                        type="button"
                        className="color-chip color-clear"
                        title={t('clearHighlight')}
                        onClick={() => vscode.postMessage({ type: 'clearColor', ids: selection })}
                    >
                        <span className="codicon codicon-clear-all" />
                    </button>
                    <IconButton
                        icon="trash"
                        title={t('delete')}
                        onClick={() => vscode.postMessage({ type: 'delete', ids: selection })}
                    />
                    <IconButton
                        icon="close"
                        title={t('clearSelection')}
                        onClick={onClearSelection}
                    />
                </span>
            )}
            {paused > 0 && (
                <button
                    type="button"
                    className="chip paused active"
                    title={t('showPaused')}
                    onClick={() => onChange({ ...filters, text: 'status:paused' })}
                >
                    <span className="codicon codicon-debug-pause" aria-hidden="true" />
                    {t('pausedCount', paused)}
                </button>
            )}
            {oob?.running && oob.url && (
                <button
                    type="button"
                    className="chip oob active mono"
                    title={`${t('oobEndpoint')}: ${oob.url} (${t('copy')})`}
                    onClick={() => vscode.postMessage({ type: 'copy', text: oob.url! })}
                >
                    <span className="codicon codicon-radio-tower" aria-hidden="true" />
                    <span className="ellipsis">{oob.url}</span>
                </button>
            )}
            <span className="spacer" />
            <div className="capture-group">
                <IconButton
                    icon={running ? 'debug-stop' : 'play'}
                    title={running ? t('stopCapture') : t('startCapture')}
                    label={running ? t('stopCapture') : t('startCapture')}
                    className={running ? 'capture-stop' : 'capture-start'}
                    onClick={() =>
                        vscode.postMessage({ type: running ? 'stopCapture' : 'startCapture' })
                    }
                />
                <IconButton
                    icon={intercepting ? 'debug-pause' : 'debug-continue'}
                    title={intercepting ? t('interceptActive') : t('interceptInactive')}
                    label={intercepting ? t('interceptActive') : t('interceptInactive')}
                    active={intercepting}
                    className="intercept-button"
                    onClick={() => onIntercepting(!intercepting)}
                />
                <IconButton
                    icon="trash"
                    title={t('clearTraffic')}
                    label={t('clearTraffic')}
                    className="clear-traffic"
                    onClick={onClearTraffic}
                />
            </div>
            <IconButton
                icon="send"
                title={t('composer')}
                active={pane === 'composer'}
                onClick={() => onPane('composer')}
            />
            <IconButton
                icon="symbol-ruler"
                title={t('rules')}
                label={rules ? String(rules) : undefined}
                active={pane === 'rules'}
                onClick={() => onPane('rules')}
            />
            <IconButton
                icon="graph"
                title={t('stats')}
                active={pane === 'stats'}
                onClick={() => onPane('stats')}
            />
            <IconButton
                icon="settings-gear"
                title={t('settings')}
                onClick={() => vscode.postMessage({ type: 'openSettings', draft: authDraft })}
            />
            <span className="toolbar-sep" />
            <IconButton
                icon="layout-panel"
                title={t('layoutStacked')}
                active={layout === 'stacked'}
                onClick={() => onLayout('stacked')}
            />
            <IconButton
                icon="layout-sidebar-right"
                title={t('layoutSide')}
                active={layout === 'side'}
                onClick={() => onLayout('side')}
            />
        </div>
    )
}
