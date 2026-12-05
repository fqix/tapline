export interface TransformResult {
    output: string
    error?: string
}

const bytesToUtf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const utf8Bytes = (text: string) => new TextEncoder().encode(text)

export function encodeBase64(text: string): TransformResult {
    try {
        let binary = ''
        const bytes = utf8Bytes(text)
        for (let i = 0; i < bytes.length; i += 8192)
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
        return { output: btoa(binary) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

export function decodeBase64(text: string): TransformResult {
    try {
        const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
        const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4)
        const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
        return { output: bytesToUtf8(bytes) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

export function encodeHex(text: string): TransformResult {
    try {
        return { output: [...utf8Bytes(text)].map((b) => b.toString(16).padStart(2, '0')).join('') }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

export function encodeUrl(text: string): TransformResult {
    try {
        return { output: encodeURIComponent(text) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

export function decodeUrl(text: string): TransformResult {
    try {
        return { output: decodeURIComponent(text) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

export function decodeHex(text: string): TransformResult {
    try {
        const clean = text.replace(/\s+/g, '').replace(/^0x/i, '')
        if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2)
            return { output: '', error: 'Invalid hex' }
        const bytes = new Uint8Array(clean.length / 2)
        for (let i = 0; i < clean.length; i += 2) bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16)
        return { output: bytesToUtf8(bytes) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

function base64urlDecode(part: string): unknown {
    const clean = part.replace(/-/g, '+').replace(/_/g, '/')
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4)
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
    const text = bytesToUtf8(bytes)
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}

function base64urlEncode(value: unknown): string {
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    let binary = ''
    const bytes = utf8Bytes(text)
    for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function decodeJwt(text: string): TransformResult {
    try {
        const token = text.trim()
        const parts = token.split('.')
        if (parts.length < 2) return { output: '', error: 'Invalid JWT' }
        const decoded = {
            header: base64urlDecode(parts[0]),
            payload: base64urlDecode(parts[1]),
            ...(parts[2] ? { signature: parts[2] } : {})
        }
        return { output: JSON.stringify(decoded, null, 2) }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

/** Encode a JWT from decoded JSON ({header,payload,signature?}) or a raw payload object. */
export function encodeJwt(text: string): TransformResult {
    try {
        const data = JSON.parse(text)
        if (!data || typeof data !== 'object') return { output: '', error: 'JSON object required' }
        const hasParts = 'header' in data || 'payload' in data
        const header = hasParts
            ? ((data as any).header ?? { alg: 'none', typ: 'JWT' })
            : { alg: 'none', typ: 'JWT' }
        const payload = hasParts ? ((data as any).payload ?? {}) : data
        const signature =
            hasParts && typeof (data as any).signature === 'string' ? (data as any).signature : ''
        const token = `${base64urlEncode(header)}.${base64urlEncode(payload)}.${signature}`
        return { output: token }
    } catch (error) {
        return { output: '', error: String(error) }
    }
}

/** Transforms by the name the transform menu uses, so a chain is just a list of keys. */
export const transforms = {
    base64Encode: encodeBase64,
    base64Decode: decodeBase64,
    hexEncode: encodeHex,
    hexDecode: decodeHex,
    jwtDecode: decodeJwt,
    jwtEncode: encodeJwt,
    urlEncode: encodeUrl,
    urlDecode: decodeUrl
} as const
export type TransformKey = keyof typeof transforms

/** Apply transforms left to right; the first error stops the chain. */
export function transformPipeline(text: string, steps: readonly TransformKey[]): TransformResult {
    let output = text
    for (const step of steps) {
        const result = transforms[step](output)
        if (result.error) return { output: '', error: result.error }
        output = result.output
    }
    return { output }
}
