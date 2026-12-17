// Chainable request/response interceptors. This runs in the capture agent, next to the
// rules engine, so callbacks see the same wire headers and lazy bodies as the proxy.
import type { Client, WireHeaders } from './inspector'
import { decodeBody, getHeader, mimeForBody, setHeader } from './rules'
import {
    matchesRequest,
    ruleMatches,
    type Headers,
    type InterceptorScope,
    type LogEntry,
    type RequestInterceptor as RequestInterceptorDescriptor,
    type ResponseInterceptor as ResponseInterceptorDescriptor
} from '../shared/model'

export type { InterceptorScope }

export type InterceptorPhase = 'request' | 'response'

export interface InterceptorContext {
    /** Session/transaction id the interceptor is handling. */
    id: string
    phase: InterceptorPhase
    log(message: string, level?: LogEntry['level']): void
}

/** Mutable request handed to a request interceptor. */
export interface InterceptedRequest {
    method: string
    url: string
    headers: WireHeaders
    httpVersion?: string
    client: Client
    /** Reads the body in full; call it only when the interceptor needs the body. */
    body(): Promise<Buffer>
    /** Replaces the body without reading the original. */
    setBody(body: string | Buffer): void
}

/** Mutable response handed to a response interceptor. */
export interface InterceptedResponse {
    status: number
    statusMessage?: string
    headers: WireHeaders
    httpVersion?: string
    /** Reads the body in full; streaming responses are buffered when this is called. */
    body(): Promise<Buffer>
    /** Replaces the body without reading the original. */
    setBody(body: string | Buffer): void
}

export interface SyntheticResponse {
    status: number
    statusMessage?: string
    headers?: Headers
    body?: string | Buffer
}

export interface RequestEdit {
    method?: string
    url?: string
    /** Header values to set; `null` removes the header. Names are case-insensitive. */
    headers?: Record<string, string | null>
    body?: string | Buffer
}

export interface ResponseEdit {
    status?: number
    statusMessage?: string
    headers?: Record<string, string | null>
    body?: string | Buffer
}

export type RequestInterceptorResult = RequestEdit & {
    /** Answer from the interceptor without contacting the upstream server. */
    respond?: SyntheticResponse
    /** Fail the request; the client receives a readable 502 (or no answer with `disconnect`). */
    error?: string
    disconnect?: boolean
}

export type ResponseInterceptorResult = ResponseEdit & {
    /** Replace the whole upstream response. Later (outer) interceptors still see it. */
    response?: SyntheticResponse
    /** Fail the response; the client receives a readable 502 (or no answer with `disconnect`). */
    error?: string
    disconnect?: boolean
}

type MaybePromise<T> = T | Promise<T>

export interface RequestInterceptor {
    id: string
    name?: string
    /** Defaults to true. */
    enabled?: boolean
    scope?: InterceptorScope
    /** Wire descriptor this callback was built from, when any. */
    descriptor?: RequestInterceptorDescriptor
    onRequest(
        request: InterceptedRequest,
        context: InterceptorContext
    ): MaybePromise<void | RequestInterceptorResult>
}

export interface ResponseInterceptor {
    id: string
    name?: string
    /** Defaults to true. */
    enabled?: boolean
    scope?: InterceptorScope
    descriptor?: ResponseInterceptorDescriptor
    onResponse(
        response: InterceptedResponse,
        request: InterceptorRequestInfo,
        context: InterceptorContext
    ): MaybePromise<void | ResponseInterceptorResult>
}

/** Build a callable interceptor from a serializable descriptor (agent wire / MCP). */
export function requestInterceptorFromDescriptor(
    descriptor: RequestInterceptorDescriptor
): RequestInterceptor {
    return {
        id: descriptor.id,
        name: descriptor.name,
        enabled: descriptor.enabled !== false,
        scope: descriptor.scope,
        descriptor,
        onRequest: () => ({
            method: descriptor.method,
            url: descriptor.url,
            headers: descriptor.headers,
            body: descriptor.body,
            respond: descriptor.respond,
            error: descriptor.error,
            disconnect: descriptor.disconnect
        })
    }
}

export function responseInterceptorFromDescriptor(
    descriptor: ResponseInterceptorDescriptor
): ResponseInterceptor {
    return {
        id: descriptor.id,
        name: descriptor.name,
        enabled: descriptor.enabled !== false,
        scope: descriptor.scope,
        descriptor,
        onResponse: () => ({
            status: descriptor.status,
            statusMessage: descriptor.statusMessage,
            headers: descriptor.headers,
            body: descriptor.body,
            response: descriptor.response,
            error: descriptor.error,
            disconnect: descriptor.disconnect
        })
    }
}

/** Request data a response interceptor can match and inspect. */
export interface InterceptorRequestInfo {
    method: string
    url: string
    headers: WireHeaders
    /** Present when the request body was already buffered for a body-scoped interceptor. */
    body?: Buffer
}

export interface RequestInput {
    id: string
    method: string
    url: string
    headers: WireHeaders
    httpVersion?: string
    client: Client
    /** Body already produced by a rule or an earlier phase. */
    body?: Buffer
    /** Reads the original body on demand. */
    read(): Promise<Buffer>
}

export interface ResponseInput {
    id: string
    status: number
    statusMessage?: string
    headers: WireHeaders
    httpVersion?: string
    body?: Buffer
    read(): Promise<Buffer>
    request: InterceptorRequestInfo
}

export type RequestOutcome =
    | {
          kind: 'modified'
          method: string
          url: string
          headers: WireHeaders
          body?: Buffer
          interceptor: string
      }
    | {
          kind: 'respond'
          response: { status: number; headers: WireHeaders; body: Buffer }
          interceptor: string
      }
    | { kind: 'error'; message: string; disconnect?: boolean; interceptor: string }

export type ResponseOutcome =
    | {
          kind: 'modified'
          status: number
          statusMessage?: string
          headers: WireHeaders
          body?: Buffer
          interceptor: string
      }
    | { kind: 'error'; message: string; disconnect?: boolean; interceptor: string }

const label = (interceptor: { id: string; name?: string }) =>
    interceptor.name?.trim() || interceptor.id

const bytes = (body: string | Buffer | undefined) =>
    body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(body)

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error))

function synthetic(response: SyntheticResponse) {
    const headers: WireHeaders = { ...response.headers }
    const body = bytes(response.body)
    if (!getHeader(headers, 'content-type'))
        setHeader(headers, 'content-type', mimeForBody(body.toString('utf8')))
    return { status: response.status, headers, body }
}

/** Apply an edit result to mutable state; `true` when something was set. */
function applyRequestEdit(
    request: { method: string; url: string; headers: WireHeaders },
    edit: RequestEdit
) {
    if (edit.method) request.method = edit.method.toUpperCase()
    if (edit.url) {
        request.url = edit.url
        setHeader(request.headers, 'host', new URL(edit.url).host)
    }
    for (const [name, value] of Object.entries(edit.headers ?? {}))
        setHeader(request.headers, name, value)
}

function applyResponseEdit(
    response: { status: number; statusMessage?: string; headers: WireHeaders },
    edit: ResponseEdit
) {
    if (edit.status) response.status = edit.status
    if (edit.statusMessage) response.statusMessage = edit.statusMessage
    for (const [name, value] of Object.entries(edit.headers ?? {}))
        setHeader(response.headers, name, value)
}

async function scopeMatches(
    scope: InterceptorScope | undefined,
    method: string,
    url: string,
    headers: WireHeaders,
    body?: () => Promise<Buffer>
): Promise<boolean> {
    if (!scope) return true
    if (!ruleMatches(scope, method, url)) return false
    if (!matchesRequest(scope.match, url, headers)) return false
    if (!scope.match?.body) return true
    if (!body) return false
    const text = decodeBody(
        await body(),
        getHeader(headers, 'content-encoding')
    ).bytes.toString('utf8')
    return text.includes(scope.match.body)
}

/**
 * Registered interceptors. Requests run in registration order, responses in reverse
 * registration order (the onion model), so the first request interceptor sees the final
 * response last. Scope matching reuses the rules' URL/method/header/query/body syntax.
 */
export class InterceptorChain {
    /** The inspector's start/stop button toggles this. An empty chain is a no-op. */
    active = true
    private requests: RequestInterceptor[] = []
    private responses: ResponseInterceptor[] = []

    addRequestInterceptor(interceptor: RequestInterceptor) {
        this.requests.push(interceptor)
        // Registering implies intent to run, even after the start/stop button stopped the chain.
        this.active = true
        return () => this.removeRequestInterceptor(interceptor.id)
    }

    removeRequestInterceptor(id: string) {
        const before = this.requests.length
        this.requests = this.requests.filter((interceptor) => interceptor.id !== id)
        return this.requests.length !== before
    }

    addResponseInterceptor(interceptor: ResponseInterceptor) {
        this.responses.push(interceptor)
        this.active = true
        return () => this.removeResponseInterceptor(interceptor.id)
    }

    removeResponseInterceptor(id: string) {
        const before = this.responses.length
        this.responses = this.responses.filter((interceptor) => interceptor.id !== id)
        return this.responses.length !== before
    }

    clear() {
        this.requests = []
        this.responses = []
    }

    get requestCount() {
        return this.requests.length
    }
    get responseCount() {
        return this.responses.length
    }

    /** Serializable view for the agent wire; callback-only interceptors list without actions. */
    listRequestDescriptors(): (RequestInterceptorDescriptor & { enabled: boolean })[] {
        return this.requests.map((interceptor) =>
            interceptor.descriptor
                ? { ...interceptor.descriptor, enabled: interceptor.enabled ?? true }
                : {
                      id: interceptor.id,
                      name: interceptor.name,
                      enabled: interceptor.enabled ?? true,
                      scope: interceptor.scope
                  }
        )
    }

    listResponseDescriptors(): (ResponseInterceptorDescriptor & { enabled: boolean })[] {
        return this.responses.map((interceptor) =>
            interceptor.descriptor
                ? { ...interceptor.descriptor, enabled: interceptor.enabled ?? true }
                : {
                      id: interceptor.id,
                      name: interceptor.name,
                      enabled: interceptor.enabled ?? true,
                      scope: interceptor.scope
                  }
        )
    }

    /** True when a response interceptor needs the request body for its scope. */
    needsRequestBody() {
        return this.responses.some(
            (interceptor) => interceptor.enabled !== false && interceptor.scope?.match?.body
        )
    }

    async runRequest(input: RequestInput, log: InterceptorContext['log']): Promise<RequestOutcome | undefined> {
        if (!this.active || !this.requests.length) return undefined
        const request = {
            method: input.method,
            url: input.url,
            headers: { ...input.headers },
            httpVersion: input.httpVersion,
            client: input.client
        }
        let body = input.body
        let bodySet = false
        const read = async () => (body ??= await input.read())
        const view: InterceptedRequest = {
            get method() {
                return request.method
            },
            set method(value: string) {
                request.method = value
            },
            get url() {
                return request.url
            },
            set url(value: string) {
                request.url = value
            },
            headers: request.headers,
            httpVersion: request.httpVersion,
            client: request.client,
            body: read,
            setBody(value: string | Buffer) {
                body = bytes(value)
                bodySet = true
            }
        }
        let matched = false
        let last = ''
        for (const interceptor of this.requests) {
            if (interceptor.enabled === false) continue
            if (
                !(await scopeMatches(
                    interceptor.scope,
                    request.method,
                    request.url,
                    request.headers,
                    read
                ))
            )
                continue
            matched = true
            last = label(interceptor)
            let result: void | RequestInterceptorResult
            try {
                result = await interceptor.onRequest(view, {
                    id: input.id,
                    phase: 'request',
                    log
                })
            } catch (error) {
                return {
                    kind: 'error',
                    message: failure(error),
                    interceptor: label(interceptor)
                }
            }
            if (result?.error)
                return {
                    kind: 'error',
                    message: result.error,
                    disconnect: result.disconnect,
                    interceptor: label(interceptor)
                }
            if (result) {
                applyRequestEdit(request, result)
                if (result.body !== undefined) {
                    body = bytes(result.body)
                    bodySet = true
                }
            }
            if (result?.respond)
                return {
                    kind: 'respond',
                    response: synthetic(result.respond),
                    interceptor: label(interceptor)
                }
        }
        if (!matched) return undefined
        return {
            kind: 'modified',
            method: request.method,
            url: request.url,
            headers: request.headers,
            body: bodySet ? body : undefined,
            interceptor: last
        }
    }

    async runResponse(
        input: ResponseInput,
        log: InterceptorContext['log']
    ): Promise<ResponseOutcome | undefined> {
        if (!this.active || !this.responses.length) return undefined
        const response = {
            status: input.status,
            statusMessage: input.statusMessage,
            headers: { ...input.headers },
            httpVersion: input.httpVersion
        }
        let body = input.body
        let bodySet = false
        const read = async () => (body ??= await input.read())
        const view: InterceptedResponse = {
            get status() {
                return response.status
            },
            set status(value: number) {
                response.status = value
            },
            get statusMessage() {
                return response.statusMessage
            },
            set statusMessage(value: string | undefined) {
                response.statusMessage = value
            },
            headers: response.headers,
            httpVersion: response.httpVersion,
            body: read,
            setBody(value: string | Buffer) {
                body = bytes(value)
                bodySet = true
            }
        }
        let matched = false
        let last = ''
        for (const interceptor of [...this.responses].reverse()) {
            if (interceptor.enabled === false) continue
            if (
                !(await scopeMatches(
                    interceptor.scope,
                    input.request.method,
                    input.request.url,
                    input.request.headers,
                    input.request.body ? async () => input.request.body! : undefined
                ))
            )
                continue
            matched = true
            last = label(interceptor)
            let result: void | ResponseInterceptorResult
            try {
                result = await interceptor.onResponse(
                    view,
                    input.request,
                    { id: input.id, phase: 'response', log }
                )
            } catch (error) {
                return { kind: 'error', message: failure(error), interceptor: last }
            }
            if (result?.error)
                return {
                    kind: 'error',
                    message: result.error,
                    disconnect: result.disconnect,
                    interceptor: last
                }
            if (result) {
                applyResponseEdit(response, result)
                if (result.response) {
                    const replacement = synthetic(result.response)
                    response.status = replacement.status
                    response.headers = replacement.headers
                    body = replacement.body
                    bodySet = true
                }
                if (result.body !== undefined) {
                    body = bytes(result.body)
                    bodySet = true
                }
            }
        }
        if (!matched) return undefined
        return {
            kind: 'modified',
            status: response.status,
            statusMessage: response.statusMessage,
            headers: response.headers,
            body: bodySet ? body : undefined,
            interceptor: last
        }
    }
}
