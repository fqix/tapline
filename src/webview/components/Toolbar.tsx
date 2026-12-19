import { useEffect, useRef, useState } from 'react'
import { isFiltered, type Filters, type Quick } from '../lib/filter'
import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import { highlightColors } from '../../shared/model'
import type { ComposeDraft, Layout, OobState, Pane } from '../types/messages'
import type { HiddenHeadersConfig } from './HiddenHeaders'
import { IconButton } from './IconButton'
import { DropdownButton } from './DropdownButton'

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

function capitalize(value: string): string {
    return value.charAt(0).toLocaleUpperCase() + value.slice(1)
}

type MenuItem = { value: string; label: string; icon?: string }

const statusCodes: MenuItem[] = ['all', '1xx', '2xx', '3xx', '4xx', '5xx'].map((value) => ({
    value,
    label: value === 'all' ? t('all') : value
}))
const states: MenuItem[] = [
    { value: 'pending', label: capitalize(t('pendingShort')) },
    { value: 'error', label: t('errors') }
]
const targetItem: MenuItem[] = [{ value: 'target', label: t('scopeTarget'), icon: 'target' }]

function isCode(value: string): boolean {
    return /^[1-5]xx$/.test(value)
}

/** Toggle a single quick filter, mirroring the previous chip behaviour. */
function toggleQuick(value: Quick | 'all', filters: Filters, onChange: (next: Filters) => void) {
    if (value === 'all') {
        onChange({ ...filters, quick: [], host: undefined, hostTarget: undefined })
        return
    }
    let next: Quick[]
    if (value === 'target') {
        const hasTarget = filters.quick.includes('target' as Quick)
        if (hasTarget) {
            next = filters.quick.filter((selected) => selected !== 'target')
        } else {
            // Choosing Target clears the host filter (the previous chip behaviour).
            next = [...new Set([...filters.quick, 'target' as Quick])]
        }
        onChange({
            ...filters,
            quick: next,
            host: hasTarget ? filters.host : undefined,
            hostTarget: undefined
        })
        return
    } else {
        next = filters.quick.includes(value)
            ? filters.quick.filter((selected) => selected !== value)
            : [...filters.quick, value]
    }
    onChange({ ...filters, quick: next })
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
    hiddenHeaders,
    onToggleHiddenHeaders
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
    hiddenHeaders: HiddenHeadersConfig
    onToggleHiddenHeaders(): void
}) {
    const [help, setHelp] = useState(false)
    const input = useRef<HTMLInputElement>(null)
    const [helpPos, setHelpPos] = useState<{ x: number; y: number } | null>(null)
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
                input.current?.focus()
                input.current?.select()
                event.preventDefault()
            }
            if (event.key === 'Escape' && help) setHelp(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [help])

    const statusSelected = filters.quick.filter(isCode)
    const statusActive = statusSelected.length > 0
    const stateSelected = filters.quick.filter(
        (q) => q === 'success' || q === 'pending' || q === 'error'
    )
    const stateActive = stateSelected.length > 0
    const colorSelected = filters.quick.filter((q) => q.startsWith('color:'))
    const colorActive = colorSelected.length > 0
    const paramsActive = filters.quick.includes('params') || filters.quick.includes('noparams')
    const vulnSelected = filters.quick.filter((q) => q.startsWith('vuln:'))
    const vulnActive = vulnSelected.length > 0
    const targetActive = filters.quick.includes('target')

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
                    onClick={(e) => {
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        setHelpPos({ x: rect.left, y: rect.bottom + 4 })
                        setHelp(!help)
                    }}
                />
                {help && helpPos && (
                    <div
                        className="filter-help"
                        style={{ left: helpPos.x, top: helpPos.y }}
                        onMouseDown={(e) => e.preventDefault()}
                    >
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
            <div className="filter-groups" role="group" aria-label="Request filters">
                <DropdownButton
                    label={`${t('categoryTarget')}: ${targetActive ? t('scopeTarget') : t('all')}`}
                    active={targetActive}
                    title={t('all')}
                    items={[
                        { value: 'all', label: t('all') },
                        { value: 'target', label: t('scopeTarget'), icon: 'target' }
                    ]}
                    selected={
                        new Set(filters.quick.includes('target' as Quick) ? ['target'] : ['all'])
                    }
                    onSelect={(value) => {
                        if (value === 'all') {
                            onChange({
                                ...filters,
                                quick: filters.quick.filter((q) => q !== 'target'),
                                host: undefined,
                                hostTarget: undefined
                            })
                        } else {
                            const hasTarget = filters.quick.includes('target' as Quick)
                            onChange({
                                ...filters,
                                quick: hasTarget
                                    ? filters.quick.filter((q) => q !== 'target')
                                    : [...filters.quick, 'target' as Quick],
                                host: hasTarget ? filters.host : undefined,
                                hostTarget: undefined
                            })
                        }
                    }}
                />
                <DropdownButton
                    label={`State: ${stateSelected.length > 0 ? stateSelected.join(', ') : t('all')}`}
                    active={stateActive}
                    title={t('state')}
                    items={[
                        { value: 'all', label: t('all') },
                        { value: 'success', label: t('success') },
                        { value: 'pending', label: capitalize(t('pendingShort')) },
                        { value: 'error', label: t('errors') }
                    ]}
                    selected={new Set(stateSelected)}
                    onSelect={(value) => {
                        if (value === 'all') {
                            onChange({
                                ...filters,
                                quick: filters.quick.filter(
                                    (q) => q !== 'success' && q !== 'pending' && q !== 'error'
                                )
                            })
                        } else {
                            const has = filters.quick.includes(value as Quick)
                            onChange({
                                ...filters,
                                quick: has
                                    ? filters.quick.filter((q) => q !== value)
                                    : [...filters.quick, value as Quick]
                            })
                        }
                    }}
                />
                <DropdownButton
                    label={`Codes: ${statusSelected.length > 0 ? statusSelected.join(', ') : t('all')}`}
                    active={statusActive}
                    title={t('codes')}
                    items={statusCodes.filter((i) => i.value !== 'all')}
                    selected={
                        new Set(
                            statusCodes
                                .map((i) => i.value)
                                .filter((v) => filters.quick.includes(v as Quick))
                        )
                    }
                    onSelect={(value) => toggleQuick(value as Quick, filters, onChange)}
                />
                <DropdownButton
                    label={`Color: ${colorActive ? colorSelected.map((c) => c.slice(7)).join(', ') : t('all')}`}
                    active={colorActive}
                    title={t('color')}
                    items={[
                        { value: 'all', label: t('all') },
                        { value: 'color:red', label: t('colorRed'), icon: 'color-mode' },
                        { value: 'color:orange', label: t('colorOrange'), icon: 'color-mode' },
                        { value: 'color:yellow', label: t('colorYellow'), icon: 'color-mode' },
                        { value: 'color:green', label: t('colorGreen'), icon: 'color-mode' },
                        { value: 'color:blue', label: t('colorBlue'), icon: 'color-mode' },
                        { value: 'color:purple', label: t('colorPurple'), icon: 'color-mode' }
                    ]}
                    selected={new Set(colorSelected)}
                    onSelect={(value) => {
                        if (value === 'all') {
                            onChange({
                                ...filters,
                                quick: filters.quick.filter((q) => !q.startsWith('color:'))
                            })
                        } else {
                            const has = filters.quick.includes(value as Quick)
                            onChange({
                                ...filters,
                                quick: has
                                    ? filters.quick.filter((q) => q !== value)
                                    : [...filters.quick, value as Quick]
                            })
                        }
                    }}
                />
                <DropdownButton
                    label={
                        filters.quick.includes('params')
                            ? `Params: ${t('paramsContains')}`
                            : filters.quick.includes('noparams')
                              ? `Params: ${t('paramsNotContains')}`
                              : `Params: ${t('all')}`
                    }
                    active={paramsActive}
                    title={t('params')}
                    items={[
                        { value: 'all', label: t('all') },
                        { value: 'params', label: t('paramsContains') },
                        { value: 'noparams', label: t('paramsNotContains') }
                    ]}
                    selected={
                        new Set(
                            filters.quick.includes('params')
                                ? ['params']
                                : filters.quick.includes('noparams')
                                  ? ['noparams']
                                  : ['all']
                        )
                    }
                    onSelect={(value) => {
                        if (value === 'all') {
                            onChange({
                                ...filters,
                                quick: filters.quick.filter(
                                    (q) => q !== 'params' && q !== 'noparams'
                                )
                            })
                        } else if (value === 'params') {
                            onChange({
                                ...filters,
                                quick: [
                                    ...filters.quick.filter(
                                        (q) => q !== 'noparams' && q !== 'params'
                                    ),
                                    'params'
                                ]
                            })
                        } else {
                            onChange({
                                ...filters,
                                quick: [
                                    ...filters.quick.filter(
                                        (q) => q !== 'params' && q !== 'noparams'
                                    ),
                                    'noparams'
                                ]
                            })
                        }
                    }}
                />
                <DropdownButton
                    label={`Vuln: ${vulnSelected.length > 0 ? vulnSelected.join(', ') : t('all')}`}
                    active={vulnActive}
                    title={t('vuln')}
                    items={[
                        { value: 'all', label: t('all') },
                        { value: 'vuln:sqli', label: t('vulnSqli') },
                        { value: 'vuln:ssrf', label: t('vulnSsrf') },
                        { value: 'vuln:xss', label: t('vulnXss') },
                        { value: 'vuln:lfi', label: t('vulnLfi') },
                        { value: 'vuln:rce', label: t('vulnRce') },
                        { value: 'vuln:cmd', label: t('vulnCmd') },
                        { value: 'vuln:xxe', label: t('vulnXxe') },
                        { value: 'vuln:ssti', label: t('vulnSsti') },
                        { value: 'vuln:fileupload', label: t('vulnFileupload') },
                        { value: 'vuln:jwt', label: t('vulnJwt') },
                        { value: 'vuln:graphql', label: t('vulnGraphql') },
                        { value: 'vuln:accesscontrol', label: t('vulnAccesscontrol') },
                        { value: 'vuln:prototypepollution', label: t('vulnPrototypepollution') },
                        { value: 'vuln:openredirect', label: t('vulnOpenredirect') },
                        { value: 'vuln:idor', label: t('vulnIdor') }
                    ]}
                    selected={new Set(vulnSelected)}
                    onSelect={(value) => {
                        if (value === 'all') {
                            onChange({
                                ...filters,
                                quick: filters.quick.filter((q) => !q.startsWith('vuln:'))
                            })
                        } else {
                            const category = value.slice('vuln:'.length)
                            const has = filters.quick.includes(value as Quick)
                            onChange({
                                ...filters,
                                quick: has
                                    ? filters.quick.filter((q) => q !== value)
                                    : [...filters.quick, value as Quick]
                            })
                        }
                    }}
                />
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
