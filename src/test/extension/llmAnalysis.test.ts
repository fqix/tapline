import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../../shared/model'
import { analyzeTraffic } from '../../extension/llmAnalysis'

const transaction = {
    id: 'request-1',
    sequence: 1,
    timestamp: 1,
    method: 'GET',
    url: 'https://example.com/?id=1&access_token=secret-token',
    host: 'example.com',
    path: '/?id=1&access_token=secret-token',
    scheme: 'https',
    client: 'test',
    requestHeaders: { authorization: 'Bearer secret', cookie: 'session=abc', 'x-trace': 'keep-me' },
    responseHeaders: { 'content-type': 'text/plain', 'set-cookie': 'sid=xyz' },
    requestBody: 'request body',
    responseBody: 'response body',
    requestBinary: false,
    responseBinary: false,
    requestBytes: 12,
    responseBytes: 13,
    truncated: false,
    state: 'completed',
    duration: 1,
    tls: true,
    frames: []
} as Transaction

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('local LLM traffic analysis', () => {
    it('sends metadata and headers but excludes bodies in metadata mode', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ data: [{ id: 'nexus-security' }] }), {
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        choices: [
                            {
                                message: {
                                    content: JSON.stringify({
                                        summary: 'Possible issue',
                                        findings: [
                                            {
                                                severity: 'high',
                                                title: 'Authorization header is present'
                                            }
                                        ]
                                    })
                                }
                            }
                        ]
                    }),
                    { status: 200 }
                )
            )
        vi.stubGlobal('fetch', fetchMock)

        const result = await analyzeTraffic(transaction, 'metadata', 'http://127.0.0.1:9931/v1/')

        expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:9931/v1/models')
        expect(fetchMock.mock.calls[1][0]).toBe('http://127.0.0.1:9931/v1/chat/completions')
        const body = JSON.parse(fetchMock.mock.calls[1][1]!.body as string)
        expect(body.response_format).toMatchObject({
            type: 'json_schema',
            json_schema: {
                name: 'traffic_analysis',
                strict: true,
                schema: {
                    required: ['summary', 'findings'],
                    properties: {
                        findings: {
                            type: 'array',
                            items: {
                                required: ['severity', 'title', 'evidence']
                            }
                        }
                    }
                }
            }
        })
        const supplied = JSON.parse(body.messages[1].content)
        // Header and query names survive for the analysis; auth values do not leave.
        expect(supplied.transaction.requestHeaders).toEqual({
            authorization: '[redacted]',
            cookie: '[redacted]',
            'x-trace': 'keep-me'
        })
        expect(supplied.transaction.responseHeaders['set-cookie']).toBe('[redacted]')
        expect(supplied.transaction.url).toContain('id=1')
        expect(supplied.transaction.url).not.toContain('secret-token')
        expect(supplied.transaction.requestBody).toBeUndefined()
        expect(result.findings[0]).toMatchObject({
            severity: 'high',
            title: 'Authorization header is present'
        })
    })

    it('includes captured text bodies in full mode', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ data: [{ id: 'nexus-security' }] }), {
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        choices: [{ message: { content: '{"summary":"","findings":[]}' } }]
                    }),
                    { status: 200 }
                )
            )
        vi.stubGlobal('fetch', fetchMock)

        await analyzeTraffic(transaction, 'full', 'http://localhost:9931/v1')
        const body = JSON.parse(fetchMock.mock.calls[1][1]!.body as string)
        const supplied = JSON.parse(body.messages[1].content)
        expect(supplied.transaction.requestBody).toBe('request body')
        expect(supplied.transaction.responseBody).toBe('response body')
    })

    it('uses the configured timeout for model discovery and analysis', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ data: [{ id: 'timeout-model' }] }), {
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        choices: [{ message: { content: '{"summary":"","findings":[]}' } }]
                    }),
                    { status: 200 }
                )
            )
        const timeout = vi
            .spyOn(AbortSignal, 'timeout')
            .mockImplementation(() => new AbortController().signal)
        vi.stubGlobal('fetch', fetchMock)

        await analyzeTraffic(transaction, 'metadata', 'http://localhost:9933/v1', 17)

        expect(timeout).toHaveBeenCalledTimes(2)
        expect(timeout).toHaveBeenNthCalledWith(1, 17_000)
        expect(timeout).toHaveBeenNthCalledWith(2, 17_000)
    })

    it('surfaces endpoint failures', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }))
        )
        await expect(
            analyzeTraffic(transaction, 'metadata', 'http://127.0.0.1:9932/v1')
        ).rejects.toThrow('LLM model discovery failed (HTTP 503)')
    })

    it('surfaces malformed model output instead of treating it as no findings', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ data: [{ id: 'nexus-security' }] }), {
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        choices: [{ message: { content: '{"summary":"suspicious"}' } }]
                    }),
                    { status: 200 }
                )
            )
        vi.stubGlobal('fetch', fetchMock)
        await expect(
            analyzeTraffic(transaction, 'metadata', 'http://localhost:9932/v1')
        ).rejects.toThrow('The LLM analysis did not include a findings array')
    })
})
