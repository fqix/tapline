import { useEffect, useState } from 'react'
import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import type { OOBEndpoint, OOBInteraction } from '../types/messages'
import { IconButton } from './IconButton'

const DEFAULT_SERVER = 'https://interactsh.com'

function newEndpointId(): string {
    return `oob${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function formatTime(ts: number): string {
    return new Date(ts).toLocaleTimeString()
}

function formatRaw(raw: string): string {
    try {
        return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
        return raw
    }
}

export function OOB({
    endpoints,
    mainId,
    interactions,
    polling,
    onCreate,
    onDelete,
    onSetMain,
    onPoll
}: {
    endpoints: OOBEndpoint[]
    mainId: string | undefined
    interactions: OOBInteraction[]
    polling: boolean
    onCreate(server?: string): void
    onDelete(id: string): void
    onSetMain(id: string): void
    onPoll(start: boolean): void
}) {
    const [server, setServer] = useState(DEFAULT_SERVER)
    const [expandedId, setExpandedId] = useState<string | undefined>(undefined)
    const [showInteractions, setShowInteractions] = useState<string | undefined>(undefined)

    useEffect(() => {
        if (polling && endpoints.length > 0) {
            const timer = setInterval(() => {
                // Polling is handled by the host
            }, 5000)
            return () => clearInterval(timer)
        }
    }, [polling, endpoints.length])

    const handleCreate = () => {
        onCreate(server || DEFAULT_SERVER)
        setServer(DEFAULT_SERVER)
    }

    const handleCopy = (url: string) => {
        vscode.postMessage({ type: 'copy', text: url })
    }

    const endpointInteractions = (endpointId: string) =>
        interactions.filter((i) => i.endpointId === endpointId)

    return (
        <div className="inspector pane oob">
            <header className="inspector-head">
                <span className="codicon codicon-globe" aria-hidden="true" />
                <span className="title">{t('oob')}</span>
                <span className="muted">{t('oobHint')}</span>
                <span className="actions">
                    <IconButton
                        icon={polling ? 'debug-pause' : 'play'}
                        title={polling ? t('oobStopPolling') : t('oobStartPolling')}
                        active={polling}
                        onClick={() => onPoll(!polling)}
                    />
                    <IconButton
                        icon="close"
                        title={t('close')}
                        onClick={() => vscode.postMessage({ type: 'closeOob' })}
                    />
                </span>
            </header>
            <div className="inspector-body padded">
                <section className="oob-create">
                    <h4 className="oob-head">{t('oobCreate')}</h4>
                    <div className="oob-create-row">
                        <input
                            type="text"
                            className="mono"
                            placeholder={t('oobServerPlaceholder')}
                            value={server}
                            onChange={(e) => setServer(e.target.value)}
                            title={t('oobServerTitle')}
                        />
                        <button type="button" className="button" onClick={handleCreate}>
                            <span className="codicon codicon-add" aria-hidden="true" />
                            {t('oobCreate')}
                        </button>
                    </div>
                    <p className="muted oob-note">{t('oobCreateNote')}</p>
                </section>

                {endpoints.length > 0 && (
                    <section className="oob-list">
                        <h4 className="oob-head">
                            {t('oobEndpoints')}
                            <span className="muted"> ({endpoints.length})</span>
                        </h4>
                        <div className="oob-items">
                            {endpoints.map((endpoint) => (
                                <div
                                    key={endpoint.id}
                                    className={`oob-item ${endpoint.id === mainId ? 'main' : ''} ${endpoint.id === expandedId ? 'expanded' : ''}`}
                                >
                                    <div
                                        className="oob-item-header"
                                        onClick={() =>
                                            setExpandedId(
                                                expandedId === endpoint.id ? undefined : endpoint.id
                                            )
                                        }
                                    >
                                        <span
                                            className="codicon codicon-chevron-right"
                                            aria-hidden="true"
                                        />
                                        <input
                                            type="radio"
                                            name="oob-main"
                                            checked={endpoint.id === mainId}
                                            onChange={() => onSetMain(endpoint.id)}
                                            title={t('oobSetMain')}
                                        />
                                        <span
                                            className={`oob-url ${endpoint.id === mainId ? 'main' : ''}`}
                                            title={endpoint.url}
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                handleCopy(endpoint.url)
                                            }}
                                        >
                                            {endpoint.url}
                                            {endpoint.id === mainId && (
                                                <span className="oob-main-badge">
                                                    {t('oobMain')}
                                                </span>
                                            )}
                                        </span>
                                        <span className="oob-server mono muted">
                                            {endpoint.server}
                                        </span>
                                        <span className="oob-actions">
                                            <IconButton
                                                icon="copy"
                                                title={t('copy')}
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    handleCopy(endpoint.url)
                                                }}
                                            />
                                            <IconButton
                                                icon="trash"
                                                title={t('delete')}
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    onDelete(endpoint.id)
                                                }}
                                            />
                                        </span>
                                    </div>
                                    {endpoint.id === expandedId && (
                                        <div className="oob-item-details">
                                            <div className="oob-detail-row">
                                                <span className="muted">
                                                    {t('oobCorrelationId')}:
                                                </span>
                                                <span
                                                    className="mono"
                                                    title={endpoint.correlationId}
                                                >
                                                    {endpoint.correlationId}
                                                </span>
                                            </div>
                                            <div className="oob-detail-row">
                                                <span className="muted">{t('oobSecret')}:</span>
                                                <span className="mono" title={endpoint.secret}>
                                                    {endpoint.secret}
                                                </span>
                                            </div>
                                            <div className="oob-detail-row">
                                                <span className="muted">{t('oobCreatedAt')}:</span>
                                                <span className="mono">
                                                    {new Date(endpoint.createdAt).toLocaleString()}
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </section>
                )}

                {interactions.length > 0 && (
                    <section className="oob-interactions">
                        <h4 className="oob-head">
                            {t('oobInteractions')}
                            <span className="muted"> ({interactions.length})</span>
                        </h4>
                        <div className="oob-interaction-list">
                            {interactions
                                .slice()
                                .reverse()
                                .map((interaction) => {
                                    const endpoint = endpoints.find(
                                        (e) => e.id === interaction.endpointId
                                    )
                                    return (
                                        <div key={interaction.id} className="oob-interaction">
                                            <div className="oob-interaction-header">
                                                <span className="oob-protocol">
                                                    {interaction.protocol.toUpperCase()}
                                                </span>
                                                <span className="oob-time mono muted">
                                                    {formatTime(interaction.timestamp)}
                                                </span>
                                                <span className="oob-endpoint mono muted">
                                                    {endpoint?.url ?? interaction.endpointId}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="button secondary oob-toggle"
                                                    onClick={() =>
                                                        setShowInteractions(
                                                            showInteractions === interaction.id
                                                                ? undefined
                                                                : interaction.id
                                                        )
                                                    }
                                                >
                                                    {showInteractions === interaction.id
                                                        ? t('hide')
                                                        : t('show')}
                                                </button>
                                            </div>
                                            {showInteractions === interaction.id && (
                                                <div className="oob-interaction-body">
                                                    <pre className="mono">
                                                        {formatRaw(interaction.raw)}
                                                    </pre>
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                        </div>
                    </section>
                )}

                {endpoints.length === 0 && interactions.length === 0 && (
                    <div className="empty">
                        <p>{t('oobEmpty')}</p>
                    </div>
                )}
            </div>
        </div>
    )
}
