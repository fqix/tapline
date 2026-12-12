import { useEffect, useMemo, useState } from 'react'
import { fuzzTargetKey, fuzzTargets, type FuzzTarget } from '../../shared/model'
import { fuzzMarkerLocations } from '../lib/fuzzMarkers'
import { fuzzSuggestions } from '../lib/fuzzSuggest'
import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import type { ComposeDraft, FuzzDraft, FuzzFile, FuzzResult } from '../types/messages'
import { composeRequest, validComposeUrl } from './Composer'
import { StatusBadge } from './StatusBadge'

export const emptyFuzzDraft = (): FuzzDraft => ({
    delayMs: 0
})

export interface FuzzStatus {
    running: boolean
    done: number
    total: number
    results: FuzzResult[]
    error?: string
}

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path
/** One payload per non-empty line, matching `loadWordlist` on the host. */
const payloadLines = (text: string) => text.split(/\r?\n/).filter(Boolean)

/** Fuzz settings for the request being edited in (Re)Play: wordlists and progress. */
export function FuzzConfig({
    request,
    draft,
    onChange,
    files,
    texts,
    onText,
    onRequest,
    status,
    onPickFiles,
    oobUrl
}: {
    request: ComposeDraft
    draft: FuzzDraft
    onChange(next: FuzzDraft): void
    /** Replace the (Re)Play draft, e.g. when a suggestion inserts $FUZZ$. */
    onRequest(next: ComposeDraft): void
    files: FuzzFile[]
    /** Payload text per wordlist; edits stay local to this panel. */
    texts: Record<string, string>
    onText(path: string, text: string): void
    status: FuzzStatus
    onPickFiles(): void
    oobUrl?: string
}) {
    const [error, setError] = useState<string>()
    /** The list whose payloads are open in the editor, independent of the chosen one. */
    const [selected, setSelected] = useState<string>()
    const suggestion = draft.file ? fuzzSuggestions(draft.file, request) : { suggestions: [] }
    /** Select the one wordlist and mark its most likely location in the request. */
    const selectList = (path: string) => {
        setSelected(path)
        onChange({ ...draft, file: path })
        if (texts[path] === undefined) vscode.postMessage({ type: 'readFuzzList', path })
        const best = fuzzSuggestions(path, request).best
        if (best) onRequest(best.apply(request))
    }
    // Open the first list and fetch its payloads once; the host sends them on demand.
    useEffect(() => {
        const path = selected ?? files[0]?.path
        if (!path) return
        if (!selected) setSelected(path)
        if (texts[path] === undefined) vscode.postMessage({ type: 'readFuzzList', path })
    }, [files, selected, texts])
    const markerLocations = useMemo(() => fuzzMarkerLocations(composeRequest(request)), [request])
    const availableTargets = useMemo(
        () => fuzzTargets(composeRequest(request)).filter((target) => target.kind === 'marker'),
        [request]
    )
    const defaultTargets = availableTargets.map(fuzzTargetKey)
    const selectedTargetKeys = draft.targetKeys
        ? draft.targetKeys.includes('marker')
            ? [
                  ...new Set([
                      ...draft.targetKeys.filter((key) => key !== 'marker'),
                      ...defaultTargets
                  ])
              ]
            : draft.targetKeys
        : defaultTargets
    const toggleTarget = (target: FuzzTarget) => {
        const key = fuzzTargetKey(target)
        const targets = selectedTargetKeys.includes(key)
            ? selectedTargetKeys.filter((selected) => selected !== key)
            : [...selectedTargetKeys, key]
        onChange({ ...draft, targetKeys: targets })
    }
    const start = () => {
        setError(undefined)
        if (!validComposeUrl(request.url)) return setError(t('fuzzInvalidUrl'))
        if (request.bodyError) return setError(request.bodyError)
        const targets = availableTargets.filter((target) =>
            selectedTargetKeys.includes(fuzzTargetKey(target))
        )
        if (!draft.file || !targets.length) return setError(t('fuzzMissing'))
        const words: Record<string, string[]> = {}
        const text = texts[draft.file]
        if (text !== undefined) words[draft.file] = payloadLines(text)
        vscode.postMessage({
            type: 'startFuzz',
            start: {
                request: composeRequest(request),
                file: draft.file,
                words,
                targets,
                delayMs: Math.max(0, Math.floor(draft.delayMs ?? 0)),
                calibrate: draft.calibrate ?? false
            }
        })
    }
    return (
        <div className="fuzz-config">
            <section>
                <h4 className="fuzz-head">{t('fuzzTargets')}</h4>
                {availableTargets.length ? (
                    <table className="fuzz-markers">
                        <thead>
                            <tr>
                                <th aria-label={t('fuzzEnabled')} />
                                <th>{t('fuzzLocation')}</th>
                                <th>{t('fuzzElement')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {availableTargets.map((target) => {
                                const targetLocation =
                                    target.kind === 'marker'
                                        ? markerLocations.find(
                                              (location) => location.targetIndex === target.index
                                          )
                                        : undefined
                                const [location, element] = targetLocation
                                    ? [
                                          fuzzMarkerLocationLabel(targetLocation.location),
                                          targetLocation.element
                                      ]
                                    : fuzzTargetLocation(target)
                                const key = fuzzTargetKey(target)
                                return (
                                    <tr key={key}>
                                        <td>
                                            <input
                                                type="checkbox"
                                                checked={selectedTargetKeys.includes(key)}
                                                onChange={() => toggleTarget(target)}
                                                aria-label={`${location}: ${element}`}
                                            />
                                        </td>
                                        <td>{location}</td>
                                        <td className="mono ellipsis">{element}</td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                ) : (
                    <p className="muted fuzz-note">{t('fuzzNoTargets')}</p>
                )}
            </section>
            <section className="fuzz-options">
                <label className="fuzz-calibrate muted" title={t('fuzzCalibrateHint')}>
                    <input
                        type="checkbox"
                        checked={draft.calibrate ?? false}
                        onChange={(e) => onChange({ ...draft, calibrate: e.target.checked })}
                    />
                    {t('fuzzCalibrate')}
                </label>
                <label className="fuzz-delay muted">
                    {t('fuzzDelay')}
                    <input
                        type="number"
                        min={0}
                        step={100}
                        value={draft.delayMs ?? 0}
                        onChange={(e) =>
                            onChange({
                                ...draft,
                                delayMs: Math.max(0, Number(e.target.value) || 0)
                            })
                        }
                    />
                    ms
                </label>
            </section>
            <section>
                <h4 className="fuzz-head">
                    {t('fuzzWordlists')}
                    <button type="button" className="button secondary" onClick={onPickFiles}>
                        {t('fuzzAddFiles')}
                    </button>
                </h4>
                {oobUrl && (
                    <p className="fuzz-oob-banner muted">
                        <span>{t('oobEndpoint')}:</span>
                        <button
                            type="button"
                            className="mono oob-url-copy"
                            title={`${oobUrl} (${t('copy')})`}
                            onClick={() => vscode.postMessage({ type: 'copy', text: oobUrl })}
                        >
                            {oobUrl}
                        </button>
                        <span>({t('oobPlaceholderHint')})</span>
                    </p>
                )}
                {files.length ? (
                    <div className="fuzz-columns">
                        <div className="fuzz-list fuzz-files">
                            {files.map((file) => (
                                <div
                                    key={file.path}
                                    className={
                                        file.path === selected ? 'fuzz-item selected' : 'fuzz-item'
                                    }
                                    onClick={() => selectList(file.path)}
                                >
                                    <input
                                        type="radio"
                                        name="fuzz-wordlist"
                                        checked={draft.file === file.path}
                                        onChange={() => selectList(file.path)}
                                        onClick={(e) => e.stopPropagation()}
                                        aria-label={nameOf(file.path)}
                                    />
                                    <span className="fuzz-file-name" title={file.path}>
                                        {nameOf(file.path)}
                                    </span>
                                    <span className="muted num">
                                        {file.error ??
                                            `${
                                                texts[file.path] === undefined
                                                    ? file.lines
                                                    : payloadLines(texts[file.path]).length
                                            } ${t('fuzzLines')}`}
                                    </span>
                                </div>
                            ))}
                        </div>
                        <div className="fuzz-payload-edit">
                            {selected ? (
                                <>
                                    <p className="muted fuzz-note">{t('fuzzEditNote')}</p>
                                    <textarea
                                        className="fuzz-payloads mono"
                                        spellCheck={false}
                                        disabled={texts[selected] === undefined}
                                        placeholder={t('fuzzLoadingList')}
                                        value={texts[selected] ?? ''}
                                        onChange={(e) => onText(selected, e.target.value)}
                                    />
                                </>
                            ) : (
                                <p className="muted fuzz-note">{t('fuzzPickList')}</p>
                            )}
                        </div>
                    </div>
                ) : (
                    <p className="muted fuzz-note">{t('fuzzNoFiles')}</p>
                )}
            </section>
            {draft.file && (
                <section>
                    <h4 className="fuzz-head">{t('fuzzSuggest')}</h4>
                    {suggestion.suggestions.length ? (
                        <div className="fuzz-suggestions">
                            {suggestion.suggestions.map((item) => (
                                <button
                                    key={item.label}
                                    type="button"
                                    className="button secondary"
                                    onClick={() => onRequest(item.apply(request))}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    ) : (
                        <p className="muted fuzz-note">{t('fuzzNoSuggestions')}</p>
                    )}
                </section>
            )}
            <section>
                <h4 className="fuzz-head">
                    {t('fuzzResults')}
                    <span className="muted">
                        {status.total ? t('fuzzProgress', status.done, status.total) : ''}
                    </span>
                    {status.running && (
                        <button
                            type="button"
                            className="button secondary"
                            onClick={() => vscode.postMessage({ type: 'stopFuzz' })}
                        >
                            {t('fuzzStop')}
                        </button>
                    )}
                    <button type="button" className="button fuzz-start" onClick={start}>
                        <span className="codicon codicon-run-all" aria-hidden="true" />
                        {t('fuzzStart')}
                    </button>
                </h4>
                {status.total > 0 && (
                    <div className="fuzz-bar">
                        <div style={{ width: `${(status.done / status.total) * 100}%` }} />
                    </div>
                )}
                {status.results.length ? (
                    <div className="fuzz-list">
                        {status.results
                            .slice()
                            .reverse()
                            .map((result, i) => (
                                <div
                                    key={i}
                                    className={result.baseline ? 'fuzz-item baseline' : 'fuzz-item'}
                                    title={result.baseline ? t('fuzzNoise') : undefined}
                                >
                                    <StatusBadge
                                        x={{
                                            status: result.status,
                                            state: result.error ? 'error' : 'completed',
                                            scheme: 'http'
                                        }}
                                    />
                                    <span
                                        className="mono ellipsis"
                                        title={`${result.target}: ${result.payload}`}
                                    >
                                        {result.payload || '(empty)'}
                                    </span>
                                    <span className="muted ellipsis">{result.target}</span>
                                    {result.baseline && (
                                        <span className="muted">{t('fuzzNoise')}</span>
                                    )}
                                </div>
                            ))}
                    </div>
                ) : (
                    <p className="muted fuzz-note">{t('fuzzNoResults')}</p>
                )}
            </section>
            {(error || status.error) && <p className="note error">{error ?? status.error}</p>}
        </div>
    )
}

function fuzzTargetLocation(target: FuzzTarget): [location: string, element: string] {
    switch (target.kind) {
        case 'marker':
            return [t('fuzzMarkedValues'), `#${target.index + 1}`]
        case 'query':
            return [t('fuzzParams'), target.name]
        case 'header':
            return [t('fuzzHeaders'), target.name]
        case 'form':
        case 'json':
            return [t('fuzzBody'), target.name]
        case 'body':
            return [t('fuzzBody'), t('fuzzWholeBody')]
    }
}

function fuzzMarkerLocationLabel(location: string) {
    switch (location) {
        case 'Params':
            return t('fuzzParams')
        case 'Headers':
            return t('fuzzHeaders')
        case 'Body':
            return t('fuzzBody')
        default:
            return location
    }
}
