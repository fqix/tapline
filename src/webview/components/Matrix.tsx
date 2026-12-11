import { useState } from 'react'
import type { ComposeRequest, Session, SessionPrivilege } from '../../shared/model'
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
    onClose
}: {
    request: ComposeRequest
    sessions: Session[]
    matrixResults: MatrixCell[]
    runMatrix(spec: MatrixSpec): void
    onClose(): void
}) {
    const [selectedSessions, setSelectedSessions] = useState<(string | undefined)[]>([undefined])
    const [selectedMethods, setSelectedMethods] = useState<string[]>(['GET'])
    const [running, setRunning] = useState(false)

    const toggleSession = (id: string | undefined) => {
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
        id === undefined ? t('noSession') : (sessions.find((s) => s.id === id)?.name ?? id)

    const sessionPrivilege = (id: string | undefined): SessionPrivilege =>
        id === undefined ? 'none' : (sessions.find((s) => s.id === id)?.privilege ?? 'none')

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

    const groupedSessions = privilegeOrder.flatMap((priv) => {
        const sessionsInPriv = sessions.filter((s) => s.privilege === priv && s.enabled)
        if (sessionsInPriv.length === 0 && priv !== 'none') return []
        return [
            { type: 'group' as const, privilege: priv, label: privilegeLabel(priv) },
            ...sessionsInPriv.map((s) => ({ type: 'session' as const, session: s }))
        ]
    })

    // Add the "no session" (unauthenticated) option at the end
    const allOptions = [
        ...groupedSessions,
        {
            type: 'group' as const,
            privilege: 'none' as SessionPrivilege,
            label: t('privilegeNone')
        },
        {
            type: 'session' as const,
            session: {
                id: 'none',
                name: t('noSession'),
                enabled: true,
                hostPatterns: [],
                headers: {},
                privilege: 'none'
            } as Session
        }
    ]

    return (
        <div className="inspector pane matrix">
            <header className="inspector-head">
                <span className="codicon codicon-comparison" aria-hidden="true" />
                <span className="title">{t('matrix')}</span>
                <span className="muted">{t('matrixHint')}</span>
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
                                    <button
                                        key={opt.session.id}
                                        type="button"
                                        className={`chip ${selectedSessions.includes(opt.session.id === 'none' ? undefined : opt.session.id) ? 'active' : ''} ${!opt.session.enabled ? 'disabled' : ''}`}
                                        onClick={() =>
                                            toggleSession(
                                                opt.session.id === 'none'
                                                    ? undefined
                                                    : opt.session.id
                                            )
                                        }
                                        disabled={!opt.session.enabled}
                                        aria-pressed={selectedSessions.includes(
                                            opt.session.id === 'none' ? undefined : opt.session.id
                                        )}
                                    >
                                        {opt.session.name}
                                    </button>
                                )
                            )}
                        </div>
                    </div>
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
                </div>
                <div className="matrix-actions">
                    <button
                        type="button"
                        className="button matrix-run"
                        disabled={running || !selectedSessions.length || !selectedMethods.length}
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
                                    const session = sessions.find((s) => s.id === id)
                                    return session?.privilege === priv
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
