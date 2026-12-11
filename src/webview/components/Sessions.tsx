import { useState } from 'react'
import type { Headers, Session, SessionPrivilege } from '../../shared/model'
import { t } from '../lib/i18n'
import { saveState, vscode } from '../lib/vscode'
import { IconButton } from './IconButton'

const newSessionId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

function newSession(): Session {
    return { id: newSessionId(), name: '', hostPatterns: [], headers: {}, enabled: true }
}

function headerText(headers: Headers): string {
    return Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n')
}

function textToHeaders(text: string): Headers {
    const headers: Headers = {}
    for (const line of text.split('\n')) {
        const at = line.indexOf(':')
        if (at <= 0) continue
        const name = line.slice(0, at).trim()
        const value = line.slice(at + 1).trim()
        if (name) headers[name] = value
    }
    return headers
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="field">
            <span className="field-label muted">{label}</span>
            {children}
        </label>
    )
}

const Text = ({
    value,
    onChange,
    placeholder,
    mono = true
}: {
    value: string
    onChange(v: string): void
    placeholder?: string
    mono?: boolean
}) => (
    <input
        className={mono ? 'mono' : ''}
        type="text"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
    />
)

const Area = ({
    value,
    onChange,
    placeholder,
    rows = 3
}: {
    value: string
    onChange(v: string): void
    placeholder?: string
    rows?: number
}) => (
    <textarea
        className="mono"
        spellCheck={false}
        rows={rows}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
    />
)

export function Sessions({
    sessions,
    onChange,
    onClose
}: {
    sessions: Session[]
    onChange(next: Session[]): void
    onClose(): void
}) {
    const [adding, setAdding] = useState(false)
    const [current, setCurrent] = useState<Session | undefined>(undefined)
    const currentId = current?.id
    const [draft, setDraft] = useState<Session>(newSession())

    const save = () => {
        setDraft({ ...draft, name: draft.name.trim(), hostPatterns: draft.hostPatterns })
        onChange([...sessions, draft])
        setAdding(false)
        setDraft(newSession())
    }

    const update = (id: string, patch: Partial<Session>) => {
        onChange(sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)))
    }

    const remove = (id: string) => {
        onChange(sessions.filter((s) => s.id !== id))
        if (current?.id === id) setCurrent(undefined)
    }

    const openEditor = (session: Session) => {
        setCurrent(session)
        setDraft({ ...session })
    }

    const saveEditor = () => {
        onChange(sessions.map((s) => (s.id === draft.id ? draft : s)))
        setCurrent(undefined)
    }

    return (
        <div className="inspector pane sessions">
            <header className="inspector-head">
                <span className="codicon codicon-account" aria-hidden="true" />
                <span className="title">{t('sessions')}</span>
                <span className="muted">{t('sessionsHint')}</span>
                <span className="actions">
                    <IconButton
                        icon="add"
                        title={t('addSession')}
                        active={adding}
                        onClick={() => setAdding(!adding)}
                    />
                    <IconButton icon="close" title={t('close')} onClick={onClose} />
                </span>
            </header>
            {adding && (
                <div className="inspector-body padded">
                    <Field label={t('sessionName')}>
                        <Text
                            value={draft.name}
                            placeholder={t('sessionNamePlaceholder')}
                            onChange={(v) => setDraft({ ...draft, name: v })}
                        />
                    </Field>
                    <Field label={t('sessionHostPatterns')}>
                        <Text
                            value={draft.hostPatterns.join(' ')}
                            placeholder={t('sessionHostPatternsPlaceholder')}
                            onChange={(v) =>
                                setDraft({ ...draft, hostPatterns: v.split(/\s+/).filter(Boolean) })
                            }
                        />
                    </Field>
                    <Field label={t('sessionHeaders')}>
                        <Area
                            value={headerText(draft.headers)}
                            placeholder="Authorization: Bearer token\nCookie: session=abc"
                            onChange={(v) => setDraft({ ...draft, headers: textToHeaders(v) })}
                            rows={4}
                        />
                    </Field>
                    <Field label={t('enabled')}>
                        <input
                            type="checkbox"
                            checked={draft.enabled}
                            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                    </Field>
                    <Field label={t('sessionPrivilege')}>
                        <select
                            value={draft.privilege ?? 'none'}
                            onChange={(e) =>
                                setDraft({
                                    ...draft,
                                    privilege: e.target.value as SessionPrivilege
                                })
                            }
                        >
                            <option value="high">{t('privilegeHigh')}</option>
                            <option value="low">{t('privilegeLow')}</option>
                            <option value="none">{t('privilegeNone')}</option>
                        </select>
                    </Field>
                    <div className="actions">
                        <button type="button" className="button" onClick={save}>
                            {t('add')}
                        </button>
                        <button
                            type="button"
                            className="button secondary"
                            onClick={() => setAdding(false)}
                        >
                            {t('cancel')}
                        </button>
                    </div>
                </div>
            )}
            {!adding && sessions.length === 0 && !current && (
                <div className="empty">
                    <div>
                        <p>{t('noSessions')}</p>
                        <button type="button" className="button" onClick={() => setAdding(true)}>
                            <span className="codicon codicon-add" aria-hidden="true" />
                            {t('addSession')}
                        </button>
                    </div>
                </div>
            )}
            {!adding && sessions.length > 0 && !current && (
                <div className="inspector-body padded">
                    <div className="session-list" role="listbox">
                        {sessions.map((session) => (
                            <div
                                key={session.id}
                                role="option"
                                aria-selected={currentId === session.id}
                                className={`session-item ${
                                    currentId === session.id ? 'selected' : ''
                                } ${session.enabled ? '' : 'disabled'}`}
                                onClick={() => openEditor(session)}
                            >
                                <input
                                    type="checkbox"
                                    checked={session.enabled}
                                    title={t('enabled')}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                        update(session.id, { enabled: e.target.checked })
                                    }
                                />
                                <span className="session-name ellipsis">{session.name}</span>
                                <span className="session-hosts mono muted ellipsis">
                                    {session.hostPatterns.length
                                        ? session.hostPatterns.join(', ')
                                        : t('allHosts')}
                                </span>
                                <span className="session-headers mono muted ellipsis">
                                    {Object.keys(session.headers).length
                                        ? Object.keys(session.headers).join(', ')
                                        : t('noHeaders')}
                                </span>
                                <span className="session-actions">
                                    <IconButton
                                        icon="trash"
                                        title={t('delete')}
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            remove(session.id)
                                        }}
                                    />
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            {current && (
                <div className="inspector-body padded">
                    <Field label={t('sessionName')}>
                        <Text
                            value={draft.name}
                            placeholder={t('sessionNamePlaceholder')}
                            onChange={(v) => setDraft({ ...draft, name: v })}
                        />
                    </Field>
                    <Field label={t('sessionHostPatterns')}>
                        <Text
                            value={draft.hostPatterns.join(' ')}
                            placeholder={t('sessionHostPatternsPlaceholder')}
                            onChange={(v) =>
                                setDraft({ ...draft, hostPatterns: v.split(/\s+/).filter(Boolean) })
                            }
                        />
                    </Field>
                    <Field label={t('sessionHeaders')}>
                        <Area
                            value={headerText(draft.headers)}
                            placeholder="Authorization: Bearer token\nCookie: session=abc"
                            onChange={(v) => setDraft({ ...draft, headers: textToHeaders(v) })}
                            rows={4}
                        />
                    </Field>
                    <Field label={t('enabled')}>
                        <input
                            type="checkbox"
                            checked={draft.enabled}
                            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                    </Field>
                    <Field label={t('sessionPrivilege')}>
                        <select
                            value={draft.privilege ?? 'none'}
                            onChange={(e) =>
                                setDraft({
                                    ...draft,
                                    privilege: e.target.value as SessionPrivilege
                                })
                            }
                        >
                            <option value="high">{t('privilegeHigh')}</option>
                            <option value="low">{t('privilegeLow')}</option>
                            <option value="none">{t('privilegeNone')}</option>
                        </select>
                    </Field>
                    <div className="actions">
                        <button type="button" className="button" onClick={saveEditor}>
                            {t('save')}
                        </button>
                        <button
                            type="button"
                            className="button secondary"
                            onClick={() => setCurrent(undefined)}
                        >
                            {t('cancel')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}
