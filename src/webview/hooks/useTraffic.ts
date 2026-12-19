import { useCallback, useEffect, useRef, useState } from 'react'
import { defaultNoiseFilters, type NoiseFilters } from '../../shared/noise'
import type { HiddenHeadersConfig } from '../components/HiddenHeaders'
import type {
    RequestInterceptor,
    ResponseInterceptor,
    Rule,
    Session,
    Transaction
} from '../../shared/model'
import { defaultFilters, matches, resetFilters, type Filters } from '../lib/filter'
import { saveState, state, uiRequest, vscode } from '../lib/vscode'
import { composeDraft } from '../types/messages'
import type {
    ComposeDraft,
    FuzzDraft,
    FuzzFile,
    FuzzResult,
    HostMessage,
    MatrixCell,
    MatrixSpec,
    OobState,
    Pane,
    ProjectMeta,
    Row
} from '../types/messages'

/**
 * Table rows, selection and the selected transaction, kept live from host messages.
 * Rows are never persisted: the host resends them on `ready`, so only the selection
 * and filters survive a hidden panel.
 */
export function useTraffic() {
    const [rows, setRows] = useState<Map<string, Row>>(() => new Map())
    const [detail, setDetail] = useState<Transaction>()
    const [selected, setSelectedState] = useState<string | undefined>(() => state().selected)
    const [filters, setFiltersState] = useState<Filters>(() => ({
        ...defaultFilters,
        text: state().filter ?? '',
        host: state().host,
        hostTarget: state().hostTarget,
        targets: state().targets ?? ''
    }))
    /** Noise groups enabled in Settings; all on until the host says otherwise. */
    const [noise, setNoise] = useState<NoiseFilters>(defaultNoiseFilters)
    /** Noisy-header display filter; mirrored from the host preference. */
    const [hiddenHeaders, setHiddenHeaders] = useState<HiddenHeadersConfig>({
        enabled: false,
        list: ''
    })
    /** Local projects, the active one and whether it has unsaved changes. */
    const [projects, setProjects] = useState<ProjectMeta[]>([])
    const [activeProjectId, setActiveProjectIdState] = useState<string | undefined>(undefined)
    const [dirtyProject, setDirtyProject] = useState<boolean>(false)
    /** Bumped when the host asks to reveal a row so the table scrolls even if already selected. */
    const [focus, setFocus] = useState<{ id: string; tick: number }>()
    const pendingFocus = useRef<string | undefined>(undefined)
    const [rules, setRulesState] = useState<Rule[]>([])
    /**
     * Ids the host found for the body/header part of the filter, keyed by that query.
     * `scanned` is every id the host has already classified for it, so a live capture
     * only ever asks about rows that arrived since.
     */
    const [remote, setRemote] = useState<{
        query: string
        ids: Set<string>
        scanned: Set<string>
    }>()
    const [pane, setPaneState] = useState<Pane>(() => {
        const saved = state().pane
        return saved && ['inspector', 'stats', 'rules', 'composer'].includes(saved)
            ? saved
            : 'inspector'
    })
    const [draft, setDraftState] = useState<ComposeDraft | undefined>(() => state().draft)
    const [fuzzDraft, setFuzzDraftState] = useState<FuzzDraft | undefined>(() => {
        const saved = state().fuzzDraft
        // Wordlists start unchecked; a saved selection is kept as the user left it.
        return saved ?? { mode: 'sniper', files: [], delayMs: 0 }
    })
    const [fuzzFiles, setFuzzFiles] = useState<FuzzFile[]>(() => state().fuzzFiles ?? [])
    /** Payload text per wordlist, loaded on demand; edits are not written back to disk. */
    const [fuzzTexts, setFuzzTexts] = useState<Record<string, string>>({})
    const editFuzzList = useCallback((path: string, text: string) => {
        setFuzzTexts((previous) => ({ ...previous, [path]: text }))
    }, [])
    const [fuzzStatus, setFuzzStatus] = useState<{
        running: boolean
        done: number
        total: number
        results: FuzzResult[]
        error?: string
        notice?: string
    }>({ running: false, done: 0, total: 0, results: [] })
    /** Sessions from `tapline.sessions` preference. */
    const [sessions, setSessionsState] = useState<Session[]>(() => state().sessions ?? [])
    /** Matrix comparison results, keyed by run. */
    const [matrixResults, setMatrixResults] = useState<MatrixCell[]>([])
    /** Request id of the Auth Matrix pane opened from the tree context menu. */
    const [authMatrixFor, setAuthMatrixFor] = useState<string | undefined>()
    /** Request id of the Authorizer pane opened from the request context menu. */
    const [authorizerFor, setAuthorizerFor] = useState<string | undefined>()
    /** Outcome of the last curl import, shown by the composer until the next one. */
    const [curlImport, setCurlImport] = useState<{ warnings: string[]; error?: string }>()
    const [pickedFile, setPickedFile] = useState<{ ruleId: string; path: string }>()
    /** OOB endpoint and callbacks, driven from Settings. */
    const [oob, setOob] = useState<OobState>({ running: false, interactions: [] })
    /** Interceptor chain state. */
    const [interceptorsActive, setInterceptorsActiveState] = useState(false)
    /** Whether every request and response is held at a breakpoint. */
    const [intercepting, setInterceptingState] = useState(false)
    /** Whether capture is currently running. */
    const [captureRunning, setCaptureRunningState] = useState(false)
    const [requestInterceptors, setRequestInterceptorsState] = useState<
        (RequestInterceptor & { enabled: boolean })[]
    >([])
    const [responseInterceptors, setResponseInterceptorsState] = useState<
        (ResponseInterceptor & { enabled: boolean })[]
    >([])
    const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

    const setFilters = useCallback((next: Filters | ((f: Filters) => Filters)) => {
        setFiltersState((prev) => {
            const value = typeof next === 'function' ? next(prev) : next
            saveState({
                filter: value.text,
                host: value.host,
                hostTarget: value.hostTarget,
                targets: value.targets
            })
            if (value.targets !== prev.targets)
                vscode.postMessage({
                    type: 'saveTargets',
                    targets: value.targets.split(/[\s,]+/).filter(Boolean)
                })
            return value
        })
    }, [])

    const select = useCallback((id: string | undefined) => {
        setSelectedState(id)
        saveState({ selected: id })
        vscode.postMessage({ type: 'select', id })
    }, [])

    const setPane = useCallback((next: Pane) => {
        setPaneState(next)
        saveState({ pane: next })
    }, [])

    const setDraft = useCallback((next: ComposeDraft | undefined) => {
        setDraftState(next)
        saveState({ draft: next })
    }, [])

    const setFuzzDraft = useCallback((next: FuzzDraft) => {
        setFuzzDraftState(next)
        saveState({ fuzzDraft: next })
    }, [])

    const setSessions = useCallback((next: Session[]) => {
        setSessionsState(next)
        saveState({ sessions: next })
        vscode.postMessage({ type: 'saveSessions', sessions: next })
    }, [])

    const runMatrix = useCallback((spec: MatrixSpec) => {
        vscode.postMessage({ type: 'matrix', spec })
    }, [])

    const oobStart = useCallback(() => {
        vscode.postMessage({ type: 'oobStart' })
    }, [])

    const oobStop = useCallback(() => {
        vscode.postMessage({ type: 'oobStop' })
    }, [])

    /** Local edit first, then one save to the host once typing pauses. */
    const setRules = useCallback((next: Rule[]) => {
        setRulesState(next)
        clearTimeout(saveTimer.current)
        saveTimer.current = setTimeout(() => {
            saveTimer.current = undefined
            vscode.postMessage({ type: 'saveRules', rules: next })
        }, 400)
    }, [])

    useEffect(() => {
        const listener = async (event: MessageEvent<HostMessage>) => {
            const message = event.data
            switch (message.type) {
                case 'rows':
                    setRows((prev) => {
                        const next = message.reset ? new Map<string, Row>() : new Map(prev)
                        for (const id of message.removed ?? []) next.delete(id)
                        for (const row of message.rows) next.set(row.id, row)
                        return next
                    })
                    return
                case 'detail':
                    setDetail(message.transaction)
                    return
                case 'focus':
                    pendingFocus.current = message.id
                    setSelectedState(message.id)
                    saveState({ selected: message.id })
                    setFocus((f) => ({ id: message.id, tick: (f?.tick ?? 0) + 1 }))
                    setPane('inspector')
                    return
                case 'host':
                    setFilters((current) =>
                        resetFilters(current, {
                            host: message.host,
                            hostTarget: message.target
                        })
                    )
                    select(undefined)
                    setPane('inspector')
                    return
                case 'clearHost':
                    setFilters((current) => ({ ...current, host: undefined }))
                    select(undefined)
                    setPane('inspector')
                    return
                case 'targets': {
                    const targets = message.targets.join(' ')
                    setFiltersState((prev) => {
                        if (prev.targets === targets) return prev
                        saveState({ targets })
                        return { ...prev, targets }
                    })
                    return
                }
                case 'rules':
                    // A save is in flight: the host echoes what we sent, keep our copy.
                    if (!saveTimer.current) setRulesState(message.rules)
                    return
                case 'noise':
                    setNoise(message.groups)
                    return
                case 'uiHiddenHeaders':
                    setHiddenHeaders({ enabled: message.enabled, list: message.list })
                    return
                case 'search':
                    setRemote((previous) =>
                        message.scanned && previous?.query === message.query
                            ? {
                                  query: message.query,
                                  ids: new Set([...previous.ids, ...message.ids]),
                                  scanned: new Set([...previous.scanned, ...message.scanned])
                              }
                            : {
                                  query: message.query,
                                  ids: new Set(message.ids),
                                  scanned: new Set(message.scanned ?? [])
                              }
                    )
                    return
                case 'pane':
                    if (message.draft) setDraft(message.draft)
                    setPane(message.pane)
                    return
                case 'curl':
                    if (message.draft) setDraft(message.draft)
                    setCurlImport({ warnings: message.warnings, error: message.error })
                    setPane('composer')
                    return
                case 'pickedFile':
                    setPickedFile({ ruleId: message.ruleId, path: message.path })
                    return
                case 'fuzzFiles':
                    setFuzzFiles((previous) => {
                        const merged = new Map(previous.map((file) => [file.path, file]))
                        for (const file of message.files) merged.set(file.path, file)
                        const files = [...merged.values()]
                        saveState({ fuzzFiles: files })
                        return files
                    })
                    return
                case 'fuzzList':
                    setFuzzTexts((previous) => ({
                        ...previous,
                        [message.path]: message.words.join('\n')
                    }))
                    return
                case 'fuzzStatus':
                    // shortcut: keep the last 200 payloads; every request stays in the table.
                    setFuzzStatus((previous) => ({
                        running: message.running,
                        done: message.done,
                        total: message.total,
                        results: message.reset
                            ? []
                            : message.result
                              ? [...previous.results, message.result].slice(-200)
                              : previous.results,
                        error: message.error,
                        notice: message.notice
                    }))
                    return
                case 'sessions':
                    setSessionsState(message.sessions)
                    saveState({ sessions: message.sessions })
                    return
                case 'matrixResult':
                    setMatrixResults(message.results)
                    return
                case 'openAuthMatrix':
                    setAuthMatrixFor(message.id)
                    return
                case 'openAuthorizer':
                    setAuthorizerFor(message.id)
                    return
                case 'oobState':
                    setOob(message.oob)
                    return
                case 'interceptors':
                    setInterceptorsActiveState(message.active)
                    setInterceptingState(message.intercepting)
                    setCaptureRunningState(message.running)
                    setRequestInterceptorsState(message.requestInterceptors)
                    setResponseInterceptorsState(message.responseInterceptors)
                    return
                case 'projects':
                    setProjects(message.projects)
                    setActiveProjectIdState(message.activeId)
                    setDirtyProject(message.dirty)
                    return
                case 'projectActive':
                    setActiveProjectIdState(message.id)
                    return
                case 'projectSaved':
                    setDirtyProject(false)
                    return
                case 'projectError':
                    await uiRequest('alert', message.error)
                    return
            }
        }
        window.addEventListener('message', listener)
        vscode.postMessage({ type: 'ready' })
        vscode.postMessage({ type: 'uiHiddenHeadersGet' })
        return () => window.removeEventListener('message', listener)
    }, [select, setFilters, setPane, setDraft])

    const setHiddenHeadersEnabled = useCallback((enabled: boolean) => {
        setHiddenHeaders((previous) => ({ ...previous, enabled }))
        vscode.postMessage({ type: 'uiHiddenHeadersSetEnabled', enabled })
    }, [])

    // Clicking a row fills the editor with that request; later updates to the same
    // transaction must not overwrite edits made there.
    const filledFor = useRef<string | undefined>(undefined)
    useEffect(() => {
        if (!selected || !detail || detail.id !== selected) {
            if (!selected) filledFor.current = undefined
            return
        }
        if (filledFor.current === selected) return
        filledFor.current = selected
        const request = composeDraft(detail)
        setDraft(request)
    }, [selected, detail, setDraft])

    // A picked file lands in its map-local rule.
    useEffect(() => {
        if (!pickedFile) return
        setPickedFile(undefined)
        setRules(
            rules.map((r) =>
                r.id === pickedFile.ruleId && r.kind === 'mapLocal'
                    ? { ...r, file: pickedFile.path }
                    : r
            )
        )
    }, [pickedFile, rules, setRules])

    // A focused row hidden by the filters would be invisible: drop the filters instead.
    useEffect(() => {
        const id = pendingFocus.current
        if (!id) return
        const row = rows.get(id)
        if (!row) return
        pendingFocus.current = undefined
        if (!matches(row, filters)) setFilters(resetFilters(filters))
    }, [rows, filters, focus, setFilters])

    // Selection vanished (clear, delete, eviction): let go of it.
    useEffect(() => {
        if (selected && rows.size && !rows.has(selected) && !pendingFocus.current) select(undefined)
    }, [rows, selected, select])

    const listInterceptors = useCallback(() => {
        vscode.postMessage({ type: 'listInterceptors' })
    }, [])

    const addRequestInterceptor = useCallback((interceptor: RequestInterceptor) => {
        vscode.postMessage({ type: 'addRequestInterceptor', interceptor })
    }, [])

    const addResponseInterceptor = useCallback((interceptor: ResponseInterceptor) => {
        vscode.postMessage({ type: 'addResponseInterceptor', interceptor })
    }, [])

    const removeRequestInterceptor = useCallback((id: string) => {
        vscode.postMessage({ type: 'removeRequestInterceptor', id })
    }, [])

    const removeResponseInterceptor = useCallback((id: string) => {
        vscode.postMessage({ type: 'removeResponseInterceptor', id })
    }, [])

    const setInterceptorsActive = useCallback((active: boolean) => {
        // flip immediately; the agent's broadcast confirms the same value
        setInterceptorsActiveState(active)
        vscode.postMessage({ type: 'setInterceptorsActive', active })
    }, [])

    const setIntercepting = useCallback((active: boolean) => {
        setInterceptingState(active)
        vscode.postMessage({ type: 'setIntercepting', active })
    }, [])

    const createProject = useCallback((name: string) => {
        vscode.postMessage({ type: 'projectCreate', name })
    }, [])
    const saveProject = useCallback(() => {
        vscode.postMessage({ type: 'projectSave' })
    }, [])
    const loadProject = useCallback((id: string) => {
        vscode.postMessage({ type: 'projectLoad', id })
    }, [])
    const deleteProject = useCallback((id: string) => {
        vscode.postMessage({ type: 'projectDelete', id })
    }, [])

    return {
        rows,
        detail: detail && detail.id === selected ? detail : undefined,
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
        setSessions,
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
        interceptorsActive,
        intercepting,
        captureRunning,
        requestInterceptors,
        responseInterceptors,
        listInterceptors,
        addRequestInterceptor,
        addResponseInterceptor,
        removeRequestInterceptor,
        removeResponseInterceptor,
        setInterceptorsActive,
        setIntercepting,
        projects,
        activeProjectId,
        dirtyProject,
        createProject,
        saveProject,
        loadProject,
        deleteProject
    }
}
