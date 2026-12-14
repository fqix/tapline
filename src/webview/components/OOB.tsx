import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import type { OOBInteraction } from '../types/messages'
import { IconButton } from './IconButton'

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
    running,
    url,
    interactions,
    onStart,
    onStop,
    onClose
}: {
    running: boolean
    url?: string
    interactions: OOBInteraction[]
    onStart(): void
    onStop(): void
    onClose(): void
}) {
    return (
        <div className="inspector pane oob">
            <header className="inspector-head">
                <span className="codicon codicon-globe" aria-hidden="true" />
                <span className="title">{t('oob')}</span>
                <span className="muted">{t('oobHint')}</span>
                <span className="actions">
                    <IconButton
                        icon={running ? 'debug-stop' : 'play'}
                        title={running ? t('oobStopPolling') : t('oobStartPolling')}
                        active={running}
                        onClick={running ? onStop : onStart}
                    />
                    <IconButton icon="close" title={t('close')} onClick={onClose} />
                </span>
            </header>
            <div className="inspector-body padded">
                <section className="oob-create">
                    <h4 className="oob-head">{t('oobEndpoint')}</h4>
                    {url ? (
                        <div className="oob-create-row">
                            <button
                                type="button"
                                className="mono oob-url-copy"
                                title={`${url} (${t('copy')})`}
                                onClick={() => vscode.postMessage({ type: 'copy', text: url })}
                            >
                                {url}
                            </button>
                            <button
                                type="button"
                                className="button secondary"
                                onClick={() => vscode.postMessage({ type: 'copy', text: url })}
                            >
                                <span className="codicon codicon-copy" aria-hidden="true" />
                                {t('copy')}
                            </button>
                        </div>
                    ) : (
                        <p className="muted oob-note">{t('oobStoppedHint')}</p>
                    )}
                    <p className="muted oob-note">{t('oobPlaceholderHint')}</p>
                </section>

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
                                .map((interaction) => (
                                    <div key={interaction.id} className="oob-interaction">
                                        <div className="oob-interaction-header">
                                            <span className="oob-protocol">
                                                {interaction.protocol.toUpperCase()}
                                            </span>
                                            <span className="oob-time mono muted">
                                                {formatTime(interaction.timestamp)}
                                            </span>
                                            <span className="oob-endpoint mono muted">
                                                {interaction.endpointId}
                                            </span>
                                        </div>
                                        <pre className="mono">{formatRaw(interaction.raw)}</pre>
                                    </div>
                                ))}
                        </div>
                    </section>
                )}

                {!url && interactions.length === 0 && (
                    <div className="empty">
                        <p>{t('oobEmpty')}</p>
                    </div>
                )}
            </div>
        </div>
    )
}
