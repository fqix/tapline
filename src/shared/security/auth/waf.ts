import type { ComposeRequest, Headers, Transaction } from '../../model'

export type WafSubmodule =
    | 'security::waf.padding'
    | 'security::waf.headers'
    | 'security::waf.content-type'
    | 'security::waf.transfer-encoding'
    | 'security::waf.encoding'
    | 'security::waf.protocol'

export const WAF_SUBMODULES: WafSubmodule[] = [
    'security::waf.padding',
    'security::waf.headers',
    'security::waf.content-type',
    'security::waf.transfer-encoding',
    'security::waf.encoding',
    'security::waf.protocol'
]

export interface WafSignal {
    vendor: 'cloudflare' | 'aws' | 'akamai' | 'azure' | 'sucuri' | 'f5' | 'imperva'
    confidence: 'high' | 'medium' | 'low'
    evidence: string[]
}

const wafSignatures: Record<
    string,
    (h: Headers, body: string, server: string | undefined) => string[]
> = {
    cloudflare: (h, _b, server) => {
        const ev: string[] = []
        if (h['cf-ray']) ev.push(`header cf-ray: ${h['cf-ray']}`)
        if (server?.includes('cloudflare')) ev.push(`server: ${server}`)
        return ev
    },
    aws: (h, _b, _server) => {
        const ev: string[] = []
        for (const [k, v] of Object.entries(h)) {
            if (/awselb|x-amzn-waf|x-amzn-requestid/i.test(k)) ev.push(`header ${k}: ${v}`)
        }
        return ev
    },
    akamai: (h, _b, server) => {
        const ev: string[] = []
        for (const [k] of Object.entries(h)) {
            if (/^akamai-|x-akamai-/i.test(k)) ev.push(`header ${k}`)
        }
        if (server?.includes('AkamaiGHost')) ev.push(`server: ${server}`)
        return ev
    },
    azure: (h, _b, server) => {
        const ev: string[] = []
        for (const [k] of Object.entries(h)) {
            if (/x-azure-ref|x-azure-/i.test(k)) ev.push(`header ${k}: ${h[k]}`)
        }
        if (server?.includes('Microsoft-HTTPAPI')) ev.push(`server: ${server}`)
        return ev
    },
    sucuri: (h, _b, server) => {
        const ev: string[] = []
        if (h['x-sucuri']) ev.push(`header x-sucuri: ${h['x-sucuri']}`)
        if (server?.includes('Sucuri/Cloudproxy')) ev.push(`server: ${server}`)
        return ev
    },
    f5: (h, _b, server) => {
        const ev: string[] = []
        for (const [k, v] of Object.entries(h)) {
            if (/via/i.test(k) && /f5|big-ip/i.test(v)) ev.push(`header ${k}: ${v}`)
        }
        return ev
    },
    imperva: (h, _b, _server) => {
        const ev: string[] = []
        for (const [k] of Object.entries(h)) {
            if (/x-imperva|incapsula/i.test(k)) ev.push(`header ${k}`)
        }
        return ev
    }
}

const wafVendors = ['cloudflare', 'aws', 'akamai', 'azure', 'sucuri', 'f5', 'imperva'] as const

/** Detect which WAF vendors apply to a captured transaction (passive fingerprinting only). */
export function detectWaf(t: Transaction): WafSignal[] {
    const h = { ...(t.requestHeaders ?? {}), ...(t.responseHeaders ?? {}) }
    const body = `${t.requestBody ?? ''}\n${t.responseBody ?? ''}`
    const server = h['server']
    const signals: WafSignal[] = []
    for (const vendor of wafVendors) {
        const evidence = wafSignatures[vendor](h, body, server)
        if (evidence.length) {
            signals.push({
                vendor,
                confidence: evidence.length >= 2 ? 'high' : 'medium',
                evidence
            })
        }
    }
    return signals
}

const PADDING = 'A'.repeat(4096)

function padBody(request: ComposeRequest): ComposeRequest {
    const body = request.body ? `${request.body}\n${PADDING}` : PADDING
    return { ...request, body }
}

function padParam(request: ComposeRequest): ComposeRequest {
    const url = new URL(request.url)
    url.searchParams.set('x_waf_pad', PADDING)
    return { ...request, url: url.toString() }
}

function hdrXff(request: ComposeRequest): ComposeRequest {
    return withHeader(request, 'x-forwarded-for', '127.0.0.1')
}

function hdrDupe(request: ComposeRequest): ComposeRequest {
    let req = withHeader(request, 'x-original-url', request.url)
    req = withHeader(req, 'x-rewrite-url', request.url)
    return req
}

function ctSwitch(request: ComposeRequest): ComposeRequest {
    const headers: Headers = {}
    let set = false
    for (const [name, value] of Object.entries(request.headers)) {
        if (name.toLowerCase() === 'content-type') {
            headers[name] =
                request.body && request.body.trim()
                    ? 'application/x-www-form-urlencoded'
                    : 'text/plain'
            set = true
        } else headers[name] = value
    }
    if (!set) headers['content-type'] = 'text/plain'
    return { ...request, headers }
}

function chunked(request: ComposeRequest): ComposeRequest {
    return withHeader(request, 'transfer-encoding', 'chunked')
}

function smuggleClte(request: ComposeRequest): ComposeRequest {
    let req = withHeader(request, 'content-length', '0')
    req = withHeader(req, 'transfer-encoding', 'chunked')
    return req
}

function parseJson(request: ComposeRequest): ComposeRequest {
    return withHeader(request, 'content-type', 'application/json')
}

function parseMultipart(request: ComposeRequest): ComposeRequest {
    return withHeader(request, 'content-type', 'multipart/form-data; boundary=----WafBoundary----')
}

function parseXml(request: ComposeRequest): ComposeRequest {
    return withHeader(request, 'content-type', 'application/xml')
}

function encodeDouble(request: ComposeRequest): ComposeRequest {
    try {
        const url = new URL(request.url)
        for (const [name, value] of url.searchParams.entries()) {
            url.searchParams.set(name, encodeURIComponent(encodeURIComponent(value)))
        }
        return { ...request, url: url.toString() }
    } catch {
        return request
    }
}

function encodeUnicode(request: ComposeRequest): ComposeRequest {
    try {
        const url = new URL(request.url)
        const segs = url.pathname.split('/').map((s) =>
            s
                ? Array.from(s)
                      .map((c) => `&#${c.charCodeAt(0)};`)
                      .join('')
                : s
        )
        url.pathname = segs.join('/')
        return { ...request, url: url.toString() }
    } catch {
        return request
    }
}

function protoDowngrade(request: ComposeRequest): ComposeRequest {
    const url = request.url.replace(/^https:/i, 'http:')
    return url === request.url ? request : { ...request, url }
}

const WAF_TECHNIQUES: [string, (request: ComposeRequest) => ComposeRequest][] = [
    ['WAF: pad body', padBody],
    ['WAF: pad param', padParam],
    ['WAF: X-Forwarded-For', hdrXff],
    ['WAF: duplicate headers', hdrDupe],
    ['WAF: switch content-type', ctSwitch],
    ['WAF: chunked transfer-encoding', chunked],
    ['WAF: smuggle CL/TE', smuggleClte],
    ['WAF: force JSON parse', parseJson],
    ['WAF: force multipart parse', parseMultipart],
    ['WAF: force XML parse', parseXml],
    ['WAF: double-encode query', encodeDouble],
    ['WAF: unicode-escape path', encodeUnicode],
    ['WAF: downgrade https to http', protoDowngrade]
]

/** One passive+active WAF bypass probe per technique. */
export function wafVariants(request: ComposeRequest): [string, ComposeRequest][] {
    return WAF_TECHNIQUES.map(([label, apply]) => [label, apply(request)])
}

/** Categorized WAF variants by submodule. */
export function categorizedWafVariants(
    request: ComposeRequest,
    module: 'security::waf' | WafSubmodule,
    enabledTests: Set<string>
): [string, ComposeRequest][] {
    const isPadding = module === 'security::waf' || module === 'security::waf.padding'
    const isHeaders = module === 'security::waf' || module === 'security::waf.headers'
    const isContentType = module === 'security::waf' || module === 'security::waf.content-type'
    const isTransferEncoding =
        module === 'security::waf' || module === 'security::waf.transfer-encoding'
    const isEncoding = module === 'security::waf' || module === 'security::waf.encoding'
    const isProtocol = module === 'security::waf' || module === 'security::waf.protocol'

    const techniques: [string, (request: ComposeRequest) => ComposeRequest][] = []
    if (isPadding && enabledTests.has('security::waf.padding')) {
        techniques.push(['WAF: pad body', padBody])
        techniques.push(['WAF: pad param', padParam])
    }
    if (isHeaders && enabledTests.has('security::waf.headers')) {
        techniques.push(['WAF: X-Forwarded-For', hdrXff])
        techniques.push(['WAF: duplicate headers', hdrDupe])
    }
    if (isContentType && enabledTests.has('security::waf.content-type')) {
        techniques.push(['WAF: switch content-type', ctSwitch])
        techniques.push(['WAF: force JSON parse', parseJson])
        techniques.push(['WAF: force multipart parse', parseMultipart])
        techniques.push(['WAF: force XML parse', parseXml])
    }
    if (isTransferEncoding && enabledTests.has('security::waf.transfer-encoding')) {
        techniques.push(['WAF: chunked transfer-encoding', chunked])
        techniques.push(['WAF: smuggle CL/TE', smuggleClte])
    }
    if (isEncoding && enabledTests.has('security::waf.encoding')) {
        techniques.push(['WAF: double-encode query', encodeDouble])
        techniques.push(['WAF: unicode-escape path', encodeUnicode])
    }
    if (isProtocol && enabledTests.has('security::waf.protocol')) {
        techniques.push(['WAF: downgrade https to http', protoDowngrade])
    }
    return techniques.map(([label, apply]) => [label, apply(request)])
}

function withHeader(request: ComposeRequest, name: string, value: string): ComposeRequest {
    const headers = Object.fromEntries(
        Object.entries(request.headers).filter(([key]) => key.toLowerCase() !== name.toLowerCase())
    )
    return { ...request, headers: { ...headers, [name]: value } }
}
