import { expect, it } from 'vitest'
import {
    decodeBase64,
    decodeHex,
    decodeJwt,
    decodeUrl,
    encodeBase64,
    encodeHex,
    encodeJwt,
    encodeUrl,
    transformPipeline
} from './transform'

it('round-trips base64 utf8', () => {
    const enc = encodeBase64('héllo ✓')
    expect(enc.error).toBeUndefined()
    expect(decodeBase64(enc.output)).toEqual({ output: 'héllo ✓' })
})

it('decodes base64url', () => {
    expect(decodeBase64('aGVsbG8')).toEqual({ output: 'hello' })
})

it('round-trips hex', () => {
    expect(encodeHex('abc')).toEqual({ output: '616263' })
    expect(decodeHex('616263')).toEqual({ output: 'abc' })
    expect(decodeHex('zz').error).toBeTruthy()
})

it('round-trips URL encoding', () => {
    expect(encodeUrl('a b/✓')).toEqual({ output: 'a%20b%2F%E2%9C%93' })
    expect(decodeUrl('a%20b%2F%E2%9C%93')).toEqual({ output: 'a b/✓' })
    expect(decodeUrl('%zz').error).toBeTruthy()
})

it('applies a transform chain in order and stops on the first error', () => {
    const encoded = transformPipeline('a b', ['base64Encode', 'base64Encode', 'urlEncode'])
    expect(encoded).toEqual({ output: 'WVNCaQ%3D%3D' })
    expect(
        transformPipeline(encoded.output, ['urlDecode', 'base64Decode', 'base64Decode'])
    ).toEqual({ output: 'a b' })
    expect(transformPipeline('zz', ['hexDecode', 'base64Encode']).error).toBeTruthy()
    expect(transformPipeline('x', [])).toEqual({ output: 'x' })
})

it('decodes and encodes jwt parts', () => {
    const token = 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjMiLCJuYW1lIjoiVGVzdCJ9.sig'
    const decoded = decodeJwt(token)
    expect(decoded.error).toBeUndefined()
    const obj = JSON.parse(decoded.output)
    expect(obj.payload.sub).toBe('123')
    const encoded = encodeJwt(decoded.output)
    expect(encoded.error).toBeUndefined()
    expect(encoded.output.split('.')).toHaveLength(3)
    const decoded2 = JSON.parse(decodeJwt(encoded.output).output)
    expect(decoded2.payload.name).toBe('Test')
})
