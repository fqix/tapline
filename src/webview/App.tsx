import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Composer, emptyDraft } from './components/Composer'
import { emptyFuzzDraft } from './components/Fuzzer'
import { Inspector } from './components/Inspector'
import { Matrix } from './components/Matrix'
import { Rules } from './components/Rules'
import { SequenceTable, type SelectOptions } from './components/SequenceTable'
import { OOB } from './components/OOB'
import { SplitPane } from './components/SplitPane'
import { Stats } from './components/Stats'
import { Toolbar } from './components/Toolbar'
import { useTraffic } from './hooks/useTraffic'
import { isNoise } from '../shared/noise'
import {
    defaultSort,
    matches,
    parseQuery,
    remoteQuery,
    resetFilters,
    sortRows,
    type Sort
} from './lib/filter'
import { t } from './lib/i18n'
import { saveState, state, vscode } from './lib/vscode'
import { composeRequest } from './components/Composer'
import { composeDraft } from './types/messages'
import type { ComposeDraft, Layout } from './types/messages'

export function App() {
    const {
        rows,
        detail,
        selected,
        select,
        filters,
        setFilters,
        focus,
        rules,
        setRules,
        remote,
        pane,
        setPane,
        draft,
        setDraft,
        fuzzDraft,
        setFuzzDraft,
        fuzzFiles,
        fuzzTexts,
        editFuzzList,
        fuzzStatus,
        sessions,
        matrixResults,
        runMatrix,
        authMatrixFor,
        setAuthMatrixFor,
        authorizerFor,
        setAuthorizerFor,
        noise,
        hiddenHeaders,
        setHiddenHeadersEnabled,
        curlImport,
        setCurlImport,
        oob,
        oobStart,
        oobStop,
        intercepting,
        setIntercepting,
        captureRunning
    } = useTraffic()
    const [layout, setLayoutState] = useState<Layout>(() => state().layout ?? 'stacked')
    const [sort, setSort] = useState<Sort>(defaultSort)
    /** Every selected row (multi-select); `selected` is the one the inspector shows. */
    const [selection, setSelection] = useState<string[]>(() => (selected ? [selected] : []))
    const anchor = useRef<string | undefined>(selected)
    const deferred = useDeferredValue(filters)
    const terms = useMemo(() => parseQuery(deferred.text), [deferred.text])
    const remoteText = useMemo(() => remoteQuery(terms), [terms])
    // Body/header terms are answered by the host. Scanning means reading every retained
    // body, so once a query is answered only the rows that arrived since are sent back.
    const answered = remote?.query === remoteText ? remote.scanned : undefined
    const unscanned = useMemo(
        () =>
            answered
                ? [...rows.values()]
                      // A pending request is still receiving its body, so an earlier
                      // answer about it can go stale; completed rows never change.
                      .filter((row) => !answered.has(row.id) || row.state === 'pending')
                      .map((row) => row.id)
                : undefined,
        [rows, answered]
    )
    useEffect(() => {
        if (!remoteText) return
        if (unscanned && !unscanned.length) return
        const timer = setTimeout(
            () =>
                vscode.postMessage({
                    type: 'search',
                    query: remoteText,
                    ...(unscanned ? { ids: unscanned } : {})
                }),
            unscanned ? 500 : 200
        )
        return () => clearTimeout(timer)
    }, [remoteText, unscanned])
    const remoteIds = remoteText
        ? remote?.query === remoteText
            ? remote.ids
            : new Set<string>()
        : undefined
    const oobHosts = useMemo(() => {
        if (!oob.url) return []
        try {
            return [new URL(oob.url).hostname]
        } catch {
            return [oob.url.replace(/^https?:\/\//, '').split(/[/:?#]/)[0]].filter(Boolean)
        }
    }, [oob.url])
    const visible = useMemo(
        () =>
            sortRows(
                [...rows.values()].filter(
                    (row) =>
                        !isNoise(row.host, row.path, noise) &&
                        matches(row, deferred, terms, remoteIds, oobHosts)
                ),
                sort
            ),
        [rows, deferred, terms, remoteIds, sort, noise, oobHosts]
    )
    const setLayout = (next: Layout) => {
        setLayoutState(next)
        saveState({ layout: next })
    }
    const clearFilters = useCallback(
        () => setFilters((current) => resetFilters(current)),
        [setFilters]
    )
    // Keep the multi-selection honest when rows disappear or the primary changes elsewhere.
    useEffect(() => {
        setSelection((s) => {
            const kept = s.filter((id) => rows.has(id))
            if (selected && !kept.includes(selected)) return [selected]
            if (!selected && kept.length) return []
            return kept.length === s.length ? s : kept
        })
    }, [rows, selected])
    const onSelect = useCallback(
        (id: string | undefined, options?: SelectOptions) => {
            if (!id) {
                setSelection([])
                select(undefined)
                return
            }
            // Statistics give way to the inspector on a click; the editors stay put.
            if (pane === 'stats') setPane('inspector')
            if (options?.range && anchor.current) {
                const ids = visible.map((r) => r.id)
                const a = ids.indexOf(anchor.current)
                const b = ids.indexOf(id)
                if (a >= 0 && b >= 0) {
                    setSelection(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
                    select(id)
                    return
                }
            }
            if (options?.toggle) {
                setSelection((s) => {
                    const next = s.includes(id) ? s.filter((x) => x !== id) : [...s, id]
                    select(next.includes(id) ? id : next.at(-1))
                    return next
                })
                anchor.current = id
                return
            }
            anchor.current = id
            setSelection([id])
            select(id)
        },
        [select, visible, pane, setPane]
    )
    const focusRow = useCallback(
        (id: string) => {
            if (!rows.has(id)) return
            onSelect(id)
            setPane('inspector')
        },
        [rows, onSelect, setPane]
    )
    const openRequest = useCallback(
        (request: ComposeDraft) => {
            setDraft(request)
            setPane('composer')
        },
        [setDraft, setPane]
    )
    const showHost = useCallback(
        (host: string) => {
            setFilters((current) => resetFilters(current, { host }))
            onSelect(undefined)
            setPane('stats')
        },
        [setFilters, onSelect, setPane]
    )
    const paused = useMemo(() => [...rows.values()].filter((r) => r.paused).length, [rows])
    const closePane = () => setPane('inspector')
    // The Auth Matrix pane opened from a tree context menu shows for that request.
    const authMatrixDetail =
        authMatrixFor && detail && detail.id === authMatrixFor ? detail : undefined
    const authorizerDetail =
        authorizerFor && detail && detail.id === authorizerFor ? detail : undefined
    const second =
        pane === 'rules' ? (
            <Rules rules={rules} onChange={setRules} onClose={closePane} />
        ) : pane === 'composer' ? (
            <Composer
                draft={draft ?? emptyDraft}
                onChange={setDraft}
                onClose={closePane}
                curlImport={curlImport}
                onImportCurl={(text) => {
                    setCurlImport(undefined)
                    vscode.postMessage({ type: 'importCurl', text })
                }}
                fuzzDraft={fuzzDraft ?? emptyFuzzDraft()}
                onFuzzDraft={setFuzzDraft}
                fuzzFiles={fuzzFiles}
                fuzzTexts={fuzzTexts}
                onFuzzText={editFuzzList}
                fuzzStatus={fuzzStatus}
                onPickFiles={() => vscode.postMessage({ type: 'pickFuzzFiles' })}
                oobUrl={oob.url}
                hiddenHeaders={hiddenHeaders}
                onDisableHiddenHeaders={() => setHiddenHeadersEnabled(false)}
                below={
                    <>
                        {draft && (
                            <Matrix
                                request={composeRequest(draft)}
                                sessions={sessions}
                                matrixResults={matrixResults}
                                runMatrix={runMatrix}
                                onClose={closePane}
                            />
                        )}
                        <OOB
                            running={oob.running}
                            url={oob.url}
                            interactions={oob.interactions}
                            onStart={oobStart}
                            onStop={oobStop}
                            onClose={closePane}
                        />
                    </>
                }
            />
        ) : pane === 'stats' ? (
            <Stats
                rows={visible}
                onSelect={focusRow}
                onHost={showHost}
                onClose={closePane}
                host={filters.host}
            />
        ) : authorizerDetail ? (
            <Matrix
                request={composeRequest(composeDraft(authorizerDetail))}
                sessions={sessions}
                matrixResults={matrixResults}
                runMatrix={runMatrix}
                onClose={() => setAuthorizerFor(undefined)}
                host={authorizerDetail.host}
                authorizer
            />
        ) : authMatrixDetail ? (
            <Matrix
                request={composeRequest(composeDraft(authMatrixDetail))}
                sessions={sessions}
                matrixResults={matrixResults}
                runMatrix={runMatrix}
                onClose={() => setAuthMatrixFor(undefined)}
                host={authMatrixDetail.host}
            />
        ) : detail ? (
            <Inspector
                x={detail}
                onFocus={focusRow}
                onCompose={openRequest}
                onFuzz={openRequest}
                sessions={sessions}
                matrixResults={matrixResults}
                runMatrix={runMatrix}
                hiddenHeaders={hiddenHeaders}
                onDisableHiddenHeaders={() => setHiddenHeadersEnabled(false)}
                onEnableHiddenHeaders={() => setHiddenHeadersEnabled(true)}
            />
        ) : selected && rows.has(selected) ? (
            <div className="empty">…</div>
        ) : (
            <div className="empty">{t('selectRow')}</div>
        )
    return (
        <div className="app">
            <Toolbar
                filters={filters}
                onChange={setFilters}
                visible={visible.length}
                total={rows.size}
                layout={layout}
                onLayout={setLayout}
                pane={pane}
                onPane={(next) => setPane(pane === next ? 'inspector' : next)}
                rules={rules.filter((r) => r.enabled).length}
                paused={paused}
                selection={selection}
                onClearSelection={() => onSelect(undefined)}
                oob={oob}
                authDraft={draft}
                hiddenHeaders={hiddenHeaders}
                onToggleHiddenHeaders={() => setHiddenHeadersEnabled(!hiddenHeaders.enabled)}
                captureRunning={captureRunning}
            />
            <SplitPane
                layout={layout}
                first={
                    <div
                        style={{
                            flex: 1,
                            minHeight: 0,
                            // The table must be a flex item to get a bounded height; without
                            // this column container .sequence's flex:1 never applies and the
                            // list grows past the pane instead of scrolling.
                            display: 'flex',
                            flexDirection: 'column'
                        }}
                    >
                        <SequenceTable
                            rows={visible}
                            total={rows.size}
                            selected={selected}
                            selection={selection}
                            onSelect={onSelect}
                            sort={sort}
                            onSort={setSort}
                            focus={focus}
                            onClearFilters={clearFilters}
                        />
                    </div>
                }
                second={second}
            />
        </div>
    )
}
