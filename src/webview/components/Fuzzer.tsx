import { useEffect, useMemo, useState } from 'react'
import { fuzzTargetKey, fuzzTargets, type FuzzTarget } from '../../shared/model'
import { fuzzMarkerLocations } from '../lib/fuzzMarkers'
import { fuzzSuggestions } from '../lib/fuzzSuggest'
import { t } from '../lib/i18n'
import { vscode } from '../lib/vscode'
import type {
    AttackMode,
    ComposeDraft,
    FuzzDraft,
    FuzzFile,
    FuzzPayloadSet,
    FuzzResult,
    FuzzStart
} from '../types/messages'
import { composeRequest, validComposeUrl } from './Composer'
import { StatusBadge } from './StatusBadge'

export const emptyFuzzDraft = (): FuzzDraft => ({
    mode: 'sniper',
    files: [],
    delayMs: 0
})

export interface FuzzStatus {
    running: boolean
    done: number
    total: number
    results: FuzzResult[]
    error?: string
    notice?: string
}

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path
/** One payload per non-empty line, matching `loadWordlist` on the host. */
const payloadLines = (text: string) => text.split(/\r?\n/).filter(Boolean)

/** Fuzz settings for the request being edited in Fuzz: wordlists and progress. */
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
    /** Replace the Fuzz draft, e.g. when a suggestion inserts $FUZZ$. */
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
    const suggestion = draft.files[0]
        ? fuzzSuggestions(draft.files[0].path, request)
        : {
              suggestions: []
          }
    /** Select one set and open its payloads in the editor. */
    const selectList = (path: string) => {
        setSelected(path)
        if (!draft.files.some((s) => s.path === path))
            onChange({ ...draft, files: [...draft.files, { path }] })
        if (texts[path] === undefined) vscode.postMessage({ type: 'readFuzzList', path })
        const best = fuzzSuggestions(path, request).best
        if (best) onRequest(best.apply(request))
    }
    const addSet = () => {
        const path = files[0]?.path
        if (!path) return
        if (draft.files.some((s) => s.path === path)) return
        onChange({ ...draft, files: [...draft.files, { path }] })
        setSelected(path)
        if (texts[path] === undefined) vscode.postMessage({ type: 'readFuzzList', path })
    }
    const removeSet = (setIndex: number) => {
        onChange({ ...draft, files: draft.files.filter((_, i) => i !== setIndex) })
    }
    const setFile = (setIndex: number, path: string) => {
        const next = [...draft.files]
        next[setIndex] = { path }
        onChange({ ...draft, files: next })
        if (texts[path] === undefined) vscode.postMessage({ type: 'readFuzzList', path })
    }
    const setMarkerSet = (markerIndex: number, setIndex: number | undefined) => {
        const next = { ...(draft.markerToSet ?? {}) }
        if (setIndex === undefined) delete next[markerIndex]
        else next[markerIndex] = setIndex
        onChange({ ...draft, markerToSet: next })
    }
    const markerLocations = useMemo(() => fuzzMarkerLocations(composeRequest(request)), [request])
    // Default marker→set mapping when switching to Pitchfork/Cluster bomb.
    useEffect(() => {
        if (draft.mode !== 'pitchfork' && draft.mode !== 'clusterBomb') return
        const markers = markerLocations.map((m) => m.targetIndex)
        const changed = markers.some((m) => draft.markerToSet?.[m] === undefined)
        if (!changed && draft.files.length) return
        const next = { ...(draft.markerToSet ?? {}) }
        for (const m of markers)
            if (next[m] === undefined) next[m] = m % Math.max(draft.files.length, 1)
        if (changed || Object.keys(next).length !== markers.length)
            onChange({ ...draft, markerToSet: next })
    }, [draft.mode, draft.files.length, markerLocations, draft.markerToSet, onChange])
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
        if (!draft.files.length || !targets.length) return setError(t('fuzzMissing'))
        const words: Record<string, string[]> = {}
        for (const set of draft.files) {
            const text = texts[set.path]
            if (text !== undefined) words[set.path] = payloadLines(text)
        }
        const start: FuzzStart = {
            request: composeRequest(request),
            mode: draft.mode,
            files: draft.files,
            targets,
            words,
            delayMs: Math.max(0, Math.floor(draft.delayMs ?? 0)),
            calibrate: draft.calibrate ?? false
        }
        if (draft.mode === 'pitchfork' || draft.mode === 'clusterBomb')
            start.markerToSet = draft.markerToSet
        vscode.postMessage({ type: 'startFuzz', start })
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
                <label className="fuzz-mode muted" title={t('fuzzModeHint')}>
                    {t('fuzzMode')}
                    <select
                        defaultValue={draft.mode}
                        onChange={(e) => onChange({ ...draft, mode: e.target.value as AttackMode })}
                    >
                        <option value="sniper">{t('fuzzModeSniper')}</option>
                        <option value="batteringRam">{t('fuzzModeBatteringRam')}</option>
                        <option value="pitchfork">{t('fuzzModePitchfork')}</option>
                        <option value="clusterBomb">{t('fuzzModeClusterBomb')}</option>
                    </select>
                </label>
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
                    <button
                        type="button"
                        className="button secondary"
                        onClick={addSet}
                        disabled={!files.length}
                    >
                        {t('fuzzAddSet')}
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
                {draft.files.length ? (
                    <div className="fuzz-sets">
                        {draft.files.map((set, i) => (
                            <div key={set.path} className="fuzz-set">
                                <select
                                    defaultValue={set.path}
                                    onChange={(e) => setFile(i, e.target.value)}
                                >
                                    {files.map((f) => (
                                        <option key={f.path} value={f.path}>
                                            {nameOf(f.path)} ({f.lines})
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    className="button secondary"
                                    onClick={() => removeSet(i)}
                                    disabled={draft.files.length === 1}
                                >
                                    ×
                                </button>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="muted fuzz-note">{t('fuzzNoSets')}</p>
                )}
                {(draft.mode === 'pitchfork' || draft.mode === 'clusterBomb') &&
                    markerLocations.length > 0 && (
                        <div className="fuzz-mapping">
                            <p className="muted fuzz-note">{t('fuzzMappingHint')}</p>
                            {markerLocations.map((m) => (
                                <div key={m.targetIndex} className="fuzz-map-row">
                                    <span>{t('fuzzMarker', m.targetIndex + 1)}</span>
                                    <select
                                        defaultValue={String(
                                            draft.markerToSet?.[m.targetIndex] ?? 0
                                        )}
                                        onChange={(e) =>
                                            setMarkerSet(
                                                m.targetIndex,
                                                Number(e.target.value) === -1
                                                    ? undefined
                                                    : Number(e.target.value)
                                            )
                                        }
                                    >
                                        <option value="-1">{t('fuzzMappingDefault')}</option>
                                        {draft.files.map((_, si) => (
                                            <option key={si} value={String(si)}>
                                                {t('fuzzSet', si + 1)}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ))}
                        </div>
                    )}
                {selected && texts[selected] !== undefined && (
                    <div className="fuzz-payload-edit">
                        <p className="muted fuzz-note">{t('fuzzEditNote')}</p>
                        <textarea
                            className="fuzz-payloads mono"
                            spellCheck={false}
                            disabled={texts[selected] === undefined}
                            placeholder={t('fuzzLoadingList')}
                            value={texts[selected] ?? ''}
                            onChange={(e) => onText(selected, e.target.value)}
                        />
                    </div>
                )}
                {!selected && <p className="muted fuzz-note">{t('fuzzPickList')}</p>}
            </section>
            {draft.files.length && (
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
            {status.notice && <p className="note notice">{status.notice}</p>}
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
