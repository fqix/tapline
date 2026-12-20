// Newline-delimited JSON between VS Code windows (clients) and the shared agent.
import type {
    AgentState,
    BreakpointEdit,
    ComposeRequest,
    Event,
    HighlightColor,
    InterceptorScope,
    LogEntry,
    RequestContext,
    RequestInterceptor,
    ResponseInterceptor,
    Rule,
    RuleChange,
    SecurityTests,
    Settings,
    Transaction
} from '../shared/model'

export type Request =
    | { method: 'hello'; settings: Settings; sessionId?: string; workspaceName?: string }
    | { method: 'settings'; settings: Settings }
    /** Update rate-limit / safety controls for automated tests; answered with the normalized state. */
    | { method: 'rateLimit.update'; securityTests: Partial<SecurityTests> }
    | { method: 'state' }
    | { method: 'snapshot' }
    | { method: 'start' }
    | { method: 'stop' }
    | { method: 'record'; value: boolean }
    | { method: 'clear' }
    | { method: 'delete'; ids: string[] }
    | {
          method: 'annotate'
          transaction: string
          note?: string
          color?: HighlightColor | null
      }
    | { method: 'compose'; request: ComposeRequest }
    /** Import captured requests (e.g. from a project) into this session's engine so they
     *  survive resyncs and are treated as captured traffic. */
    | { method: 'importTransactions'; transactions: Transaction[] }
    | { method: 'resendFrame'; transaction: string; frame: string }
    /** Group the selected requests, in capture order, for the MCP tools to read. */
    | { method: 'context'; name?: string; ids: string[] }
    /** Continue a transaction held at a breakpoint, with edits. */
    | { method: 'resume'; transaction: string; edit?: BreakpointEdit }
    /** Fail a transaction held at a breakpoint. */
    | { method: 'abort'; transaction: string }
    /** Change the session's rules; answers once a window has stored the change. */
    | { method: 'rules'; change: RuleChange }
    /** A window stored (or failed to store) the change of a `rules` event. */
    | { method: 'rulesSaved'; ack: string; error?: string }
    | { method: 'logs' }
    /** Interceptor management. */
    | { method: 'listInterceptors' }
    | { method: 'addRequestInterceptor'; interceptor: RequestInterceptor }
    | { method: 'addResponseInterceptor'; interceptor: ResponseInterceptor }
    | { method: 'removeRequestInterceptor'; id: string }
    | { method: 'removeResponseInterceptor'; id: string }
    | { method: 'setInterceptorsActive'; active: boolean }
    /** Hold every request and response at a breakpoint while active. */
    | { method: 'setIntercepting'; active: boolean }
    /** Stop capture and exit so a newer build can take over; clients respawn it. */
    | { method: 'shutdown' }
    /** Promote a healthy staged agent to the shared endpoint after upgrade. */
    | { method: 'promote' }

export interface Responses {
    hello: AgentState
    settings: AgentState
    /** Confirmation of the applied rate-limit state. */
    'rateLimit.update': SecurityTests
    state: AgentState
    snapshot: { state: AgentState; transactions: Transaction[] }
    start: AgentState
    stop: AgentState
    record: AgentState
    clear: AgentState
    delete: AgentState
    annotate: AgentState
    compose: Transaction
    importTransactions: AgentState
    resendFrame: AgentState
    context: RequestContext
    resume: AgentState
    abort: AgentState
    rules: Rule[]
    rulesSaved: AgentState
    logs: LogEntry[]
    shutdown: AgentState
    promote: AgentState
    listInterceptors: {
        active: boolean
        intercepting: boolean
        requests: (RequestInterceptor & { enabled: boolean })[]
        responses: (ResponseInterceptor & { enabled: boolean })[]
    }
    addRequestInterceptor: { id: string }
    addResponseInterceptor: { id: string }
    removeRequestInterceptor: boolean
    removeResponseInterceptor: boolean
    setInterceptorsActive: boolean
    setIntercepting: boolean
}

export type Message =
    { id: number; result: unknown } | { id: number; error: string } | { event: Event }

/** Bumped whenever the wire format changes so stale agents are never reused. */
// Bumped: rateLimit.update added; a same-version rebuild would otherwise reuse a stale agent.
export const PROTOCOL = 'tapline-agent-13'
