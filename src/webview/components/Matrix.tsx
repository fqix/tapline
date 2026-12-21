import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
    authorizerFlags,
    dedupeSessions,
    sessionsForAuthorizer,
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
    host,
    authorizer
}: {
    request: ComposeRequest
    sessions: Session[]
    matrixResults: MatrixCell[]
    runMatrix(spec: MatrixSpec): void
    onClose(): void
    /** Set for the Auth Matrix on a clicked request: only sessions in scope of this host, >=2 required, method fixed. */
    host?: string
    /** Authorizer mode: same-subdomain sessions only, >=1 required, Anonymous always runs as column 1. */
    authorizer?: boolean
}) {
    const scoped = host !== undefined || authorizer === true
    const candidates = useMemo(
        () =>
            authorizer
                ? sessionsForAuthorizer(sessions, host ?? '')
                : host
                  ? sessionsInScope(sessions, host)
                  : dedupeSessions(sessions),
        [sessions, host, authorizer]
    )
    const enabledCandidates = candidates.filter((s) => s.enabled)
    const preselect = authorizer ? 1 : 2
    const [selectedSessions, setSelectedSessions] = useState<(string | undefined)[]>(() =>
        scoped ? enabledCandidates.slice(0, preselect).map((s) => s.id) : [undefined]
    )
    const [selectedMethods, setSelectedMethods] = useState<string[]>(() => [
        scoped ? request.method : 'GET'
    ])
    const [running, setRunning] = useState(false)
    const touched = useRef(false)

    // Sessions arrive asynchronously; until the user picks, pre-select the first in scope (two for Auth Matrix).
    const candidateKey = enabledCandidates.map((s) => s.id).join('\n')
    useEffect(() => {
        if (scoped && !touched.current)
            setSelectedSessions(enabledCandidates.slice(0, preselect).map((s) => s.id))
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
            // Authorizer: the anonymous baseline (undefined session) always runs first.
            sessions: authorizer
                ? [undefined, ...selectedSessions.filter((id) => id !== undefined)]
                : selectedSessions,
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

    // Authorizer lists its sessions flat; the other modes group by privilege (plus No session).
    const allOptions = authorizer
        ? enabledCandidates.map((s) => ({ type: 'session' as const, session: s }))
        : privilegeOrder.flatMap((priv) => {
              const sessionsInPriv = enabledCandidates.filter((s) => privOf(s) === priv)
              if (!sessionsInPriv.length && priv !== 'none') return []
              return [
                  { type: 'group' as const, privilege: priv, label: privilegeLabel(priv) },
                  ...sessionsInPriv.map((s) => ({ type: 'session' as const, session: s })),
                  ...(priv === 'none'
                      ? [{ type: 'session' as const, session: noSessionOption }]
                      : [])
              ]
          })

    const realSelected = selectedSessions.filter((id) => id !== undefined).length
    const minSessions = authorizer ? 1 : scoped ? 2 : 1
    const canRun =
        !running &&
        selectedSessions.length > 0 &&
        selectedMethods.length > 0 &&
        realSelected >= minSessions

    // Authorizer verdicts: each session column against the anonymous baseline and its peers.
    const anonymousCell = cellFor(undefined, request.method)
    const authorizerColumns = selectedSessions
        .filter((id) => id !== undefined)
        .map((id) => ({ id: id as string, cell: cellFor(id, request.method) }))
        .map((col, index, cols) => ({
            ...col,
            flags: authorizerFlags(
                col.cell,
                anonymousCell,
                cols.flatMap((peer, i) => (i !== index && peer.cell ? [peer.cell] : []))
            )
        }))
    const authorizerRows = [
        {
            label: t('statusCode'),
            value: (c?: MatrixCell) => (c?.error ? c.error : c ? String(c.status ?? '—') : '—')
        },
        { label: t('responseSize'), value: (c?: MatrixCell) => (c ? `${c.bodySize ?? 0} B` : '—') },
        {
            label: t('responseTime'),
            value: (c?: MatrixCell) => (c ? `${c.duration ?? 0} ms` : '—')
        }
    ]

    return (
        <div className="inspector pane matrix">
            <header className="inspector-head">
                <span className="codicon codicon-comparison" aria-hidden="true" />
                <span className="title">
                    {authorizer ? t('authorizer') : scoped ? t('authMatrix') : t('matrix')}
                </span>
                <span className="muted">
                    {authorizer
                        ? t('authorizerHint')
                        : scoped
                          ? t('authMatrixHint')
                          : t('matrixHint')}
                </span>
                <span className="actions">
                    <IconButton icon="close" title={t('close')} onClick={onClose} />
                </span>
            </header>
            <div className="inspector-body padded">
                <div className="matrix-base">
                    <div className="matrix-request-row">
                        <span className="mono ellipsis" title={request.url}>
                            {request.url}
                        </span>
                        <span className="mono method-badge">{request.method}</span>
                    </div>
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
                {authorizer && enabledCandidates.length === 0 && (
                    <p className="muted">{t('authorizerNoSessions')}</p>
                )}
                {authorizer && enabledCandidates.length > 0 && realSelected < 1 && (
                    <p className="muted">{t('authorizerNeedSession')}</p>
                )}
                {!authorizer && scoped && enabledCandidates.length < 2 && (
                    <p className="muted">{t('authMatrixNoSessions')}</p>
                )}
                {!authorizer && scoped && enabledCandidates.length >= 2 && realSelected < 2 && (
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
                {authorizer && matrixResults.length > 0 && (
                    <div
                        className="authorizer-table"
                        style={{
                            gridTemplateColumns: `10rem repeat(${authorizerColumns.length + 1}, minmax(7rem, 1fr))`
                        }}
                    >
                        <div className="authorizer-cell authorizer-head" />
                        <div className="authorizer-cell authorizer-head">{t('anonymous')}</div>
                        {authorizerColumns.map(({ id, flags }) => (
                            <div
                                key={id}
                                className={`authorizer-cell authorizer-head${
                                    flags.matchesAnonymous
                                        ? ' authorizer-match'
                                        : flags.identicalToPeer
                                          ? ' authorizer-identical'
                                          : ''
                                }`}
                            >
                                <span className="authorizer-session">{sessionLabel(id)}</span>
                                {flags.matchesAnonymous && (
                                    <span className="authorizer-flag">{t('matchesAnonymous')}</span>
                                )}
                                {!flags.matchesAnonymous && flags.identicalToPeer && (
                                    <span className="authorizer-flag">
                                        {t('identicalResponse')}
                                    </span>
                                )}
                            </div>
                        ))}
                        {authorizerRows.map((row) => (
                            <Fragment key={row.label}>
                                <div className="authorizer-cell authorizer-row-label">
                                    {row.label}
                                </div>
                                <div
                                    key={`${row.label}-anonymous`}
                                    className="authorizer-cell"
                                    title={
                                        anonymousCell
                                            ? `${anonymousCell.status ?? '—'} · ${anonymousCell.duration ?? 0} ms · ${anonymousCell.bodySize ?? 0} B${anonymousCell.error ? ` · ${anonymousCell.error}` : ''}`
                                            : '—'
                                    }
                                >
                                    {row.value(anonymousCell)}
                                </div>
                                {authorizerColumns.map(({ id, cell, flags }) => (
                                    <div
                                        key={`${row.label}-${id}`}
                                        className={`authorizer-cell${
                                            flags.matchesAnonymous
                                                ? ' authorizer-match'
                                                : flags.identicalToPeer
                                                  ? ' authorizer-identical'
                                                  : ''
                                        }`}
                                        title={
                                            cell
                                                ? `${cell.status ?? '—'} · ${cell.duration ?? 0} ms · ${cell.bodySize ?? 0} B${cell.error ? ` · ${cell.error}` : ''}`
                                                : '—'
                                        }
                                    >
                                        {row.value(cell)}
                                    </div>
                                ))}
                            </Fragment>
                        ))}
                    </div>
                )}
                {!authorizer && matrixResults.length > 0 && (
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
                {scoped && !authorizer && matrixResults.length > 0 && (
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
