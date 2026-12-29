import type { CaptureTarget } from '../../utils/environment'
import { parameterInfo } from '../../shared/suspiciousParams'
import {
    detectAuthModules,
    detectSecurityFindings,
    detectSecurityModules,
    type AuthModule,
    type SecurityModule
} from '../../shared/security'
import type {
    BreakpointEdit,
    ComposeRequest,
    FuzzTarget,
    HighlightColor,
    InterceptorScope,
    Project,
    ProjectData,
    ProjectMeta,
    RequestInterceptor,
    ResponseInterceptor,
    Rule,
    RulePhase,
    Session,
    TrafficFinding,
    Transaction,
    WafRecord
} from '../../shared/model'
import type { StatsSnapshot } from '../../shared/stats'

/** Copy a captured request into an editable composer/fuzzer draft. */
export function composeDraft(t: Transaction): ComposeDraft {
    return {
        method: t.method,
        url: t.url,
        headers: Object.entries(t.requestHeaders)
            .map(([name, value]) => `${name}: ${value}`)
            .join('\n'),
        body: t.requestBinary ? '' : t.requestBody,
        replayOf: t.id
    }
}

/** Lightweight row for the sequence table: no headers, bodies or frames. */
export type Row = Pick<
    Transaction,
    | 'note'
    | 'color'
    | 'id'
    | 'sequence'
    | 'timestamp'
    | 'method'
    | 'host'
    | 'serverAddress'
    | 'path'
    | 'url'
    | 'scheme'
    | 'httpVersion'
    | 'state'
    | 'status'
    | 'duration'
    | 'requestBytes'
    | 'responseBytes'
    | 'tls'
    | 'error'
    | 'replayOf'
    | 'paused'
    | 'local'
> & {
    /** Response media type without parameters, for the host overview tally. */
    contentType: string
    websocket: boolean
    events: number | undefined
    grpc: boolean
    grpcStatus: number | undefined
    /** Number of rules that acted on the transaction. */
    rules: number
    /** Vulnerability classes of the request's query/form parameter names. */
    paramHits: string[]
    /** Whether the request has any query, form, multipart or JSON parameters. */
    hasParams: boolean
    /** Findings from automatic local LLM analysis, when enabled. */
    aiFindings?: TrafficFinding[]
    securityFindings?: TrafficFinding[]
    aiAnalyzing?: boolean
    aiError?: string
    /** Detected authentication modules for the security-tests submenu. */
    authModules?: AuthModule[]
    /** All detected security modules (auth + bypass403 + waf + cookie) for the security-tests submenu. */
    securityModules?: SecurityModule[]
    /** WAF detection record for this transaction. */
    waf?: WafRecord
}

/** Row projection shared by the extension host and tests. */
export function toRow(t: Transaction): Row {
    const params = parameterInfo(t)
    const type = Object.entries(t.responseHeaders ?? {}).find(
        ([k]) => k.toLowerCase() === 'content-type'
    )?.[1]
    return {
        id: t.id,
        note: t.note,
        color: t.color,
        sequence: t.sequence,
        timestamp: t.timestamp,
        method: t.method,
        host: t.host,
        serverAddress: t.serverAddress,
        path: t.path,
        url: t.url,
        scheme: t.scheme,
        httpVersion: t.httpVersion,
        state: t.state,
        status: t.status,
        duration: t.duration,
        requestBytes: t.requestBytes,
        responseBytes: t.responseBytes,
        tls: t.tls,
        error: t.error,
        replayOf: t.replayOf,
        paused: t.paused,
        local: t.local,
        rules: t.rules?.length ?? 0,
        paramHits: params.categories,
        hasParams: params.hasParams,
        contentType: (type ?? '').split(';')[0].trim().toLowerCase(),
        websocket: t.frames.length > 0 || t.status === 101 || t.scheme.startsWith('ws'),
        events: t.events?.length,
        grpc: t.grpc !== undefined,
        grpcStatus: t.grpc?.status,
        authModules: detectAuthModules(t),
        securityModules: detectSecurityModules(t),
        securityFindings: t.securityFindings ?? detectSecurityFindings(t),
        waf: t.waf
    }
}

/** Messages from the extension host to the panel. */
export type HostMessage =
    | {
          type: 'settings'
          values: Record<string, unknown>
          /** Request whose auth mechanisms filter the Security Tests (null = none). */
          authDraft?: ComposeDraft | null
          /** Endpoint the agent currently serves, for the MCP section. */
          mcp?: { url?: string }
          /** OOB endpoint state for the OOB section. */
          oob?: { running: boolean; url?: string }
          /** What the environment variables resolve to on this machine. */
          target?: CaptureTarget
          vscodeProxy?: {
              configured: boolean
              canSet: boolean
              effective: string
              scope: 'user' | 'workspace' | 'folder'
              matches: boolean
          }
          saved?: string
          error?: string
      }
    /** `reset` replaces the whole table; otherwise the rows are upserts. */
    | { type: 'rows'; rows: Row[]; reset: boolean; removed?: string[] }
    /** Full record for the selected row, pushed on selection and on every change to it. */
    | { type: 'detail'; transaction: Transaction }
    /** Select a row and scroll it into view (tree click, replay). */
    | { type: 'focus'; id: string }
    /** Filter the table to one host and show its overview. */
    | { type: 'host'; host: string; target?: boolean }
    /** Clear the host filter while preserving other filters. */
    | { type: 'clearHost' }
    /** Target hosts and extensions, shared with the traffic tree. */
    | { type: 'targets'; targets: string[] }
    /** The current rule set (on ready and whenever the setting changes). */
    | { type: 'rules'; rules: Rule[] }
    /** The current session list (on ready and whenever it changes). */
    | { type: 'sessions'; sessions: Session[] }
    /** Noise groups enabled in Settings; matching rows are hidden. */
    | { type: 'noise'; groups: Record<string, boolean> }
    /**
     * Ids matching the host-evaluated part of a filter query (bodies, headers).
     * `scanned` lists the ids the answer covers when it is a delta.
     */
    | { type: 'search'; query: string; ids: string[]; scanned?: string[] }
    /** Open a side pane; `draft` prefills the Fuzz request. */
    | { type: 'pane'; pane: Pane; draft?: ComposeDraft }
    /** Open the Auth Matrix pane for one request (triggered from the tree context menu). */
    | { type: 'openAuthMatrix'; id: string }
    /** Open the Authorizer pane for one request (triggered from the request context menu). */
    | { type: 'openAuthorizer'; id: string }
    /** Result of `importCurl`: the draft to show, plus what could not be imported. */
    | { type: 'curl'; draft?: ComposeDraft; warnings: string[]; error?: string }
    /** A file chosen for a map-local rule. */
    | { type: 'pickedFile'; ruleId: string; path: string }
    | { type: 'frameResent'; id: string; frameId: string; error?: string }
    /** Wordlists read by the host, with the number of payloads loaded from each. */
    | { type: 'fuzzFiles'; files: FuzzFile[] }
    /** Payloads of one wordlist, requested when the user opens it in the editor. */
    | { type: 'fuzzList'; path: string; words: string[] }
    /** Wordlist directory: one entry per built-in or custom list. */
    | { type: 'wordlists'; lists: WordlistDir[]; selected?: string; words?: string[] }
    /** Payloads of one wordlist, sent in reply to `readWordlist`. */
    | { type: 'wordList'; path: string; words: string[] }
    /** Confirmation that a wordlist was saved (path of the list that changed). */
    | { type: 'wordlistSaved'; path: string }
    /** A save/reset/delete failure. */
    | { type: 'wordlistError'; error: string }
    /** One message per payload, plus start and finish messages without a result. */
    | {
          type: 'fuzzStatus'
          running: boolean
          done: number
          total: number
          reset?: boolean
          result?: FuzzResult
          error?: string
          /** One-time notice shown at the start of a run (e.g. active global delay). */
          notice?: string
      }
    /** One session × method cell per matrix combination. */
    | { type: 'matrixResult'; results: MatrixCell[] }
    /** OOB endpoint state and every interaction received so far. */
    | { type: 'oobState'; oob: OobState }
    /** Current interceptor state (active flag, global intercept mode, registered interceptors). */
    | {
          type: 'interceptors'
          active: boolean
          intercepting: boolean
          running: boolean
          requestInterceptors: (RequestInterceptor & { enabled: boolean })[]
          responseInterceptors: (ResponseInterceptor & { enabled: boolean })[]
      }
    /** The local projects, the active one and whether the active one has unsaved changes. */
    | { type: 'projects'; projects: ProjectMeta[]; activeId: string | undefined; dirty: boolean }
    /** The enabled targets (hosts/patterns) synced from the extension host. */
    | { type: 'targets'; targets: string[] }
    /** The active project id (set after load/create/delete). */
    | { type: 'projectActive'; id: string | undefined }
    /** Confirmation that the active project was persisted. */
    | { type: 'projectSaved'; id: string }
    /** A project operation failed. */
    | { type: 'projectError'; error: string }
    /** Hidden-headers state: enabled + comma-separated list. */
    | { type: 'uiHiddenHeaders'; enabled: boolean; list: string }
    /** Result of a `uiRequest` dialog shown in the extension host. */
    | { type: 'uiResult'; id: number; ok: boolean | string | undefined }
    /** Stats snapshot for the sidebar stats view (global or scoped). */
    | { type: 'stats'; snapshot: StatsSnapshot }

/** Messages from the panel to the extension host. */
export type PanelMessage =
    | { type: 'setVSCodeProxy' | 'removeVSCodeProxy' }
    | { type: 'openSettings'; draft?: ComposeDraft | null }
    | { type: 'closeSettings' | 'openRules' | 'openMcp' }
    | { type: 'statsScope'; scope: 'all' }
    | { type: 'loadSettings' }
    | { type: 'saveSetting'; key: string; value: unknown }
    | { type: 'ready' }
    | { type: 'compareOriginal' | 'editNote' | 'copyResponse'; id: string }
    | { type: 'copy'; text: string }
    | { type: 'copyCurl'; ids: string[] }
    /** Group the selected requests as one ordered flow and hand it to the MCP endpoint. */
    | { type: 'sendContext'; ids: string[] }
    | { type: 'compare'; ids: string[] }
    | { type: 'replay'; id: string }
    | { type: 'resendFrame'; id: string; frameId: string }
    | { type: 'openText'; id: string }
    | { type: 'openBody'; id: string; side: 'request' | 'response' }
    | { type: 'select'; id: string | undefined }
    | { type: 'delete'; ids: string[] }
    | { type: 'exportHar'; ids: string[] }
    | { type: 'saveTargets'; targets: string[] }
    | { type: 'saveRules'; rules: Rule[] }
    /** Replace the whole session list. */
    | { type: 'saveSessions'; sessions: Session[] }
    /** Run a session × method matrix comparison against one base request. */
    | { type: 'matrix'; spec: MatrixSpec }
    | { type: 'pickFile'; ruleId: string }
    | { type: 'resume'; id: string; edit: BreakpointEdit }
    | { type: 'abort'; id: string }
    | { type: 'compose'; request: ComposeRequest }
    | { type: 'pickFuzzFiles' }
    /** Load one wordlist's payloads for viewing or editing in the webview. */
    | { type: 'readFuzzList'; path: string }
    /** Load one wordlist's payloads in the Wordlists panel editor. */
    | { type: 'readWordlist'; path: string }
    /** Persist edits to one wordlist. `words` is one entry per line. */
    | { type: 'saveWordlist'; path: string; words: string[] }
    /** Create a new empty custom wordlist (the host prompts for a name). */
    | { type: 'newWordlist' }
    /** Delete one custom wordlist. */
    | { type: 'deleteWordlist'; path: string }
    /** Revert one built-in wordlist to its default payloads (removes the override). */
    | { type: 'resetWordlist'; path: string }
    /** Revert every built-in override and clear every custom wordlist. */
    | { type: 'resetAllWordlists' }
    | { type: 'startFuzz'; start: FuzzStart }
    | { type: 'stopFuzz' }
    /** Parse a curl command on the host (curlconverter) into a composer draft. */
    | { type: 'importCurl'; text: string }
    /** List local projects (host replies with `projects`). */
    | { type: 'projectsList' }
    /** Create a new project (host replies with `projectActive`). */
    | { type: 'projectCreate'; name: string }
    /** Save the active project's current targets/hosts/sessions/requests to disk. */
    | { type: 'projectSave' }
    /** Replace in-memory targets/hosts/sessions/requests with the project's snapshot. */
    | { type: 'projectLoad'; id: string }
    /** Delete a project from disk. */
    | { type: 'projectDelete'; id: string }
    /** Read hidden-headers state from the host. */
    | { type: 'uiHiddenHeadersGet' }
    /** Persist whether hidden headers are enabled. */
    | { type: 'uiHiddenHeadersSetEnabled'; enabled: boolean }
    /** Persist the comma-separated hidden-headers list. */
    | { type: 'uiHiddenHeadersSetList'; list: string }
    /**
     * Evaluate the host-side terms of a filter query; `ids` restricts the scan to the
     * rows the panel has not had an answer for yet.
     */
    | { type: 'search'; query: string; ids?: string[] }
    /** Start or stop the OOB endpoint (interactsh). */
    | { type: 'oobStart' | 'oobStop' }
    /** Set highlight color on multiple transactions. */
    | { type: 'setColor'; ids: string[]; color: HighlightColor }
    /** Clear highlight color on multiple transactions. */
    | { type: 'clearColor'; ids: string[] }
    /** Interceptor management. */
    | { type: 'listInterceptors' }
    | { type: 'addRequestInterceptor'; interceptor: RequestInterceptor }
    | { type: 'addResponseInterceptor'; interceptor: ResponseInterceptor }
    | { type: 'removeRequestInterceptor'; id: string }
    | { type: 'removeResponseInterceptor'; id: string }
    | { type: 'setInterceptorsActive'; active: boolean }
    /** Hold every request and response at a breakpoint while active. */
    | { type: 'setIntercepting'; active: boolean }
    /** Start or stop capture. */
    | { type: 'startCapture' | 'stopCapture' }
    /** Clear all captured traffic. */
    | { type: 'clearTraffic' }
    /** Open the captured browser in an external browser window. */
    | { type: 'openBrowser' }
    /** Ask the extension host to show a native dialog (confirm/alert/prompt). */
    | {
          type: 'uiRequest'
          id: number
          kind: 'alert' | 'confirm' | 'prompt'
          prompt: string
          value?: string
      }

/** One payload sent by the fuzzer; the request itself is in the traffic table. */
export interface FuzzResult {
    id?: string
    target: string
    payload: string
    status?: number
    error?: string
    /** The reply matched the auto-calibration baseline (same status and size). */
    baseline?: boolean
}

export interface FuzzFile {
    path: string
    lines: number
    error?: string
}

/** One entry in the wordlist directory shown by the Wordlists panel. */
export interface WordlistDir {
    path: string
    lines: number
    /** True for a built-in list (e.g. `builtin/xss`), false for a custom one. */
    builtin: boolean
    /** True when a built-in list has edits saved as an override. */
    modified: boolean
}

export type AttackMode = 'sniper' | 'batteringRam' | 'pitchfork' | 'clusterBomb'
export type { ProjectMeta }

/** One payload set: a wordlist file plus optional in-memory edits. */
export interface FuzzPayloadSet {
    /** Wordlist path (key used to look up `words` overrides and cached lists). */
    path: string
}

export interface FuzzStart {
    request: ComposeRequest
    /** Attack mode: how payload sets combine across `$FUZZ$` markers. */
    mode: AttackMode
    /** Payload sets in order; set 0 is the single set for Sniper/Battering Ram. */
    files: FuzzPayloadSet[]
    targets: FuzzTarget[]
    /** Payloads edited in the webview, keyed by set path; used instead of file contents. */
    words?: Record<string, string[]>
    /** Send random-payload baseline requests and mark matching replies as noise. */
    calibrate?: boolean
    /** Marker index → set index (0-based into `files`) for Pitchfork/Cluster bomb. */
    markerToSet?: Record<number, number>
}

export type Layout = 'stacked' | 'side'
/** What the second split pane shows besides the inspector. */
export type Pane = 'inspector' | 'stats' | 'rules' | 'composer' | 'matrix'

/** Fuzz wordlists; the base request is the same draft the Fuzz editor holds. */
export interface FuzzDraft {
    /** Attack mode. */
    mode: AttackMode
    /** Payload sets in order. */
    files: FuzzPayloadSet[]
    /** Enabled request locations, stored as `fuzzTargetKey` values. */
    targetKeys?: string[]
    /** Send random-payload baseline requests and mark matching replies as noise. */
    calibrate?: boolean
    /** Marker index → set index (0-based into `files`) for Pitchfork/Cluster bomb. */
    markerToSet?: Record<number, number>
}

/** One session × method cell in the matrix comparison. */
export interface MatrixCell {
    session: string | undefined // undefined = no session (unauthenticated)
    method: string
    status?: number
    duration?: number
    bodySize?: number
    error?: string
    transactionId?: string
    /** Whether the response body matches the original request's response body. */
    bodySame?: boolean
}

/** Specification of a matrix run: one base request, chosen sessions and methods. */
export interface MatrixSpec {
    request: ComposeRequest
    sessions: (string | undefined)[] // undefined = no session
    methods: string[]
}

/** Composer contents; headers are `Name: value` lines. */
export interface ComposeDraft {
    method: string
    url: string
    headers: string
    body: string
    bodyEncoding?: 'base64'
    bodyDraft?: import('../lib/body').BodyDraft
    bodyError?: string
    /** Transaction the draft was copied from (Edit & Resend). */
    replayOf?: string
}

export type { RulePhase }

export interface PanelState {
    selected?: string
    tab?: string
    layout?: Layout
    filter?: string
    host?: string
    hostTarget?: boolean
    ratio?: number
    collapsed?: string[]
    bodyView?: Record<string, string>
    /** Sequence table column widths in px, keyed by column. */
    columns?: Record<string, number>
    pane?: Pane
    draft?: ComposeDraft
    fuzzDraft?: FuzzDraft
    fuzzFiles?: FuzzFile[]
    /** Named sessions (tapline.sessions) applied to matching requests. */
    sessions?: Session[]
    /** Id of the rule shown in the editor. */
    rule?: string
    /** Request and response side by side, or one tab strip. */
    inspector?: 'split' | 'tabs'
    inspectorRatio?: number
    requestTab?: string
    responseTab?: string
    /** OOB endpoint state and interactions (interactsh). */
    oobState?: OobState
}

/** The window's single OOB endpoint and the callbacks it received. */
export interface OobState {
    running: boolean
    /** Hostname payloads get for `{{OUT-OF-BAND}}`; absent while stopped. */
    url?: string
    interactions: OOBInteraction[]
}

/** An OOB interaction (DNS, HTTP, etc.) received on an endpoint. */
export interface OOBInteraction {
    id: string
    endpointId: string
    /** Type of interaction: dns, http, smtp, etc. */
    protocol: string
    /** Raw interaction data. */
    raw: string
    /** Parsed interaction data (for HTTP). */
    http?: {
        method: string
        path: string
        headers: Record<string, string>
        body: string
    }
    /** When the interaction was received. */
    timestamp: number
}
