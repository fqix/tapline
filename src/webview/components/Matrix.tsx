import { useEffect, useMemo, useRef, useState } from 'react'
import {
    dedupeSessions,
    sessionsInScope,
    type ComposeRequest,
    type Session,
    type SessionPrivilege
} from '../../shared/model'
import type { MatrixCell, MatrixSpec } from '../types/messages'
import { t } from '../lib/i18n'
import { IconButton } from './IconButton'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']

function statusColor(status?: number): string {
    if (!status) return 'muted'
    if (status < 300) return 'ok'
    if (status < 400) return 'warn'
    if (status < 500) return 'error'
    return 'error'
}

export function Matrix({
    request,
    sessions,
    matrixResults,
    runMatrix,
    onClose,
    host
}: {
    request: ComposeRequest
    sessions: Session[]
    matrixResults: MatrixCell[]
    runMatrix(spec: MatrixSpec): void
    onClose(): void
    /** Set for the Auth Matrix on a clicked request: only sessions in scope of this host, >=2 required, method fixed. */
    host?: string
}) {
    const scoped = host !== undefined
    const candidates = useMemo(
        () => (host ? sessionsInScope(sessions, host) : dedupeSessions(sessions)),
        [sessions, host]
    )
    const enabledCandidates = candidates.filter((s) => s.enabled)
    const [selectedSessions, setSelectedSessions] = useState<(string | undefined)[]>(() =>
        scoped ? enabledCandidates.slice(0, 2).map((s) => s.id) : [undefined]
    )
    const [selectedMethods, setSelectedMethods] = useState<string[]>(() => [
        scoped ? request.method : 'GET'
    ])
    const [running, setRunning] = useState(false)
    const touched = useRef(false)

    // Sessions arrive asynchronously; until the user picks, pre-select the first two in scope.
    const candidateKey = enabledCandidates.map((s) => s.id).join('\n')
    useEffect(() => {
        if (scoped && !touched.current)
            setSelectedSessions(enabledCandidates.slice(0, 2).map((s) => s.id))
        // enabledCandidates is derived from candidateKey.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [candidateKey, scoped])
    useEffect(() => {
        if (matrixResults.length) setRunning(false)
    }, [matrixResults])

    const toggleSession = (id: string | undefined) => {
        touched.current = true
        setSelectedSessions((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
        )
    }

    const toggleMethod = (method: string) => {
        setSelectedMethods((prev) =>
            prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method]
        )
    }

    const run = () => {
        setRunning(true)
        runMatrix({
            request,
            sessions: selectedSessions,
            methods: selectedMethods
        })
    }

    const cellFor = (sessionId: string | undefined, method: string): MatrixCell | undefined =>
        matrixResults.find((c) => c.session === sessionId && c.method === method)

    const sessionLabel = (id: string | undefined) =>
        id === undefined ? t('noSession') : (candidates.find((s) => s.id === id)?.name ?? id)

    const privOf = (session: Session): SessionPrivilege => session.privilege ?? 'none'

    const privilegeLabel = (priv: SessionPrivilege) => {
        switch (priv) {
            case 'high':
                return t('privilegeHigh')
            case 'low':
                return t('privilegeLow')
            case 'none':
            default:
                return t('privilegeNone')
        }
    }

    const privilegeOrder: SessionPrivilege[] = ['high', 'low', 'none']

    const noSessionOption: Session = {
        id: 'none',
        name: t('noSession'),
        enabled: true,
        hostPatterns: [],
        headers: {},
        privilege: 'none'
    }

    const allOptions = privilegeOrder.flatMap((priv) => {
        const sessionsInPriv = enabledCandidates.filter((s) => privOf(s) === priv)
        if (!sessionsInPriv.length && priv !== 'none') return []
        return [
            { type: 'group' as const, privilege: priv, label: privilegeLabel(priv) },
            ...sessionsInPriv.map((s) => ({ type: 'session' as const, session: s })),
            ...(priv === 'none' ? [{ type: 'session' as const, session: noSessionOption }] : [])
        ]
    })

    const realSelected = selectedSessions.filter((id) => id !== undefined).length
    const minSessions = scoped ? 2 : 1
    const canRun =
        !running &&
        selectedSessions.length > 0 &&
        selectedMethods.length > 0 &&
        realSelected >= minSessions

    return (
        <div className="inspector pane matrix">
            <header className="inspector-head">
                <span className="codicon codicon-comparison" aria-hidden="true" />
                <span className="title">{scoped ? t('authMatrix') : t('matrix')}</span>
                <span className="muted">{scoped ? t('authMatrixHint') : t('matrixHint')}</span>
                <span className="actions">
                    <IconButton icon="close" title={t('close')} onClick={onClose} />
                </span>
            </header>
            <div className="inspector-body padded">
                <div className="matrix-base">
                    <Field label={t('requestUrl')}>
                        <span className="mono ellipsis">{request.url}</span>
                    </Field>
                    <Field label={t('method')}>
                        <span className="mono">{request.method}</span>
                    </Field>
                </div>
                <div className="matrix-selections">
                    <div className="matrix-selection-group">
                        <span className="selection-label">{t('sessions')}</span>
                        <div className="selection-chips">
                            {allOptions.map((opt) =>
                                opt.type === 'group' ? (
                                    <span key={opt.privilege} className="selection-group-label">
                                        {opt.label}
                                    </span>
                                ) : (
                                    <label
                                        key={opt.session.id}
                                        className={`chip ${selectedSessions.includes(opt.session.id === 'none' ? undefined : opt.session.id) ? 'active' : ''} ${!opt.session.enabled ? 'disabled' : ''}`}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={selectedSessions.includes(
                                                opt.session.id === 'none'
                                                    ? undefined
                                                    : opt.session.id
                                            )}
                                            disabled={!opt.session.enabled}
                                            onChange={() =>
                                                toggleSession(
                                                    opt.session.id === 'none'
                                                        ? undefined
                                                        : opt.session.id
                                                )
                                            }
                                        />
                                        {opt.session.name}
                                    </label>
                                )
                            )}
                        </div>
                    </div>
                    {!scoped && (
                        <div className="matrix-selection-group">
                            <span className="selection-label">{t('methods')}</span>
                            <div className="selection-chips">
                                {METHODS.map((method) => (
                                    <button
                                        key={method}
                                        type="button"
                                        className={`chip ${selectedMethods.includes(method) ? 'active' : ''}`}
                                        onClick={() => toggleMethod(method)}
                                        aria-pressed={selectedMethods.includes(method)}
                                    >
                                        {method}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
                {scoped && enabledCandidates.length < 2 && (
                    <p className="muted">{t('authMatrixNoSessions')}</p>
                )}
                {scoped && enabledCandidates.length >= 2 && realSelected < 2 && (
                    <p className="muted">{t('authMatrixNeedSessions')}</p>
                )}
                <div className="matrix-actions">
                    <button
                        type="button"
                        className="button matrix-run"
                        disabled={!canRun}
                        onClick={run}
                    >
                        {running ? t('running') : t('runMatrix')}
                    </button>
                </div>
                {matrixResults.length > 0 && (
                    <div className="matrix-grid">
                        <div className="matrix-header-cell">{t('session')}</div>
                        {selectedMethods.map((method) => (
                            <div key={method} className="matrix-header-cell">
                                {method}
                            </div>
                        ))}
                        {privilegeOrder.map((priv) => {
                            const sessionsInPriv = selectedSessions
                                .filter((id) => {
                                    if (id === undefined) return priv === 'none'
                                    const session = candidates.find((s) => s.id === id)
                                    return session ? privOf(session) === priv : priv === 'none'
                                })
                                .map((id) => (id === undefined ? 'none' : id))
                            if (sessionsInPriv.length === 0) return null
                            return (
                                <div key={`group-${priv}`} className="matrix-privilege-group">
                                    <div
                                        className="matrix-group-label"
                                        style={{ gridColumn: `1 / ${selectedMethods.length + 2}` }}
                                    >
                                        {privilegeLabel(priv)}
                                    </div>
                                    {sessionsInPriv.map((sessionId) => {
                                        const label = sessionLabel(
                                            sessionId === 'none' ? undefined : sessionId
                                        )
                                        return (
                                            <div key={sessionId} className="matrix-row">
                                                <div className="matrix-row-label">{label}</div>
                                                {selectedMethods.map((method) => {
                                                    const cell = cellFor(
                                                        sessionId === 'none'
                                                            ? undefined
                                                            : sessionId,
                                                        method
                                                    )
                                                    return (
                                                        <div
                                                            key={method}
                                                            className={`matrix-cell ${cell ? statusColor(cell.status) : 'empty'}`}
                                                            title={
                                                                cell
                                                                    ? `${cell.status ?? '—'} · ${cell.duration ?? 0} ms · ${cell.bodySize ?? 0} B${
                                                                          cell.error
                                                                              ? ` · ${cell.error}`
                                                                              : ''
                                                                      }`
                                                                    : '—'
                                                            }
                                                        >
                                                            {cell ? (cell.status ?? '—') : '—'}
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )
                                    })}
                                </div>
                            )
                        })}
                    </div>
                )}
                {scoped && matrixResults.length > 0 && (
                    <div className="matrix-summary">
                        {selectedSessions
                            .filter((id) => id !== undefined)
                            .map((id) => (
                                <div key={id} className="matrix-row-label">
                                    {sessionLabel(id)}
                                </div>
                            ))}
                        {(
                            [
                                {
                                    label: t('statusCode'),
                                    value: (c?: MatrixCell) => (c ? String(c.status ?? '—') : '—')
                                },
                                {
                                    label: t('responseSize'),
                                    value: (c?: MatrixCell) => (c ? `${c.bodySize ?? 0} B` : '—')
                                },
                                {
                                    label: t('responseTime'),
                                    value: (c?: MatrixCell) => (c ? `${c.duration ?? 0} ms` : '—')
                                },
                                {
                                    label: t('bodyMatch'),
                                    value: (c?: MatrixCell) =>
                                        c ? (c.bodySame ? t('bodySame') : t('bodyDifferent')) : '—',
                                    match: (c?: MatrixCell) => c?.bodySame === true
                                }
                            ] as {
                                label: string
                                value: (c?: MatrixCell) => string
                                match?: (c?: MatrixCell) => boolean
                            }[]
                        ).map((row) => (
                            <div key={row.label} className="matrix-row">
                                <div className="matrix-row-label">{row.label}</div>
                                {selectedSessions
                                    .filter((id) => id !== undefined)
                                    .map((id) => {
                                        const cell = cellFor(id, request.method)
                                        const same = row.match ? row.match(cell) : false
                                        const cellClass = row.match
                                            ? cell
                                                ? same
                                                    ? 'ok'
                                                    : 'error'
                                                : 'muted'
                                            : 'muted'
                                        return (
                                            <div
                                                key={id}
                                                className={`matrix-cell ${cellClass}`}
                                                title={
                                                    cell
                                                        ? `${cell.status ?? '—'} · ${cell.duration ?? 0} ms · ${cell.bodySize ?? 0} B`
                                                        : '—'
                                                }
                                            >
                                                {row.value(cell)}
                                            </div>
                                        )
                                    })}
                            </div>
                        ))}
                    </div>
                )}
                {running && <p className="muted">{t('matrixRunning')}</p>}
            </div>
        </div>
    )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="field">
            <span className="field-label muted">{label}</span>
            {children}
        </label>
    )
}
