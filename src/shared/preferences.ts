import { NOISE_GROUPS, noisePatternsPreferenceKey, noisePreferenceKey } from './noise'
import { DEFAULT_HIDDEN_HEADERS } from './hiddenHeaders'
import { WAF_SUBMODULES, BYPASS403_SUBMODULES, COOKIE_SUBMODULES } from './security'

/** Auth security test modules in catalog order: [module id, submodule count]. */
export const AUTH_TEST_MODULES = [
    ['jwt', 17],
    ['oauth2_oidc', 32],
    ['saml', 20],
    ['wsfed', 10],
    ['cas', 10],
    ['chain', 10],
    ['common', 8]
] as const
/** Every auth test id (`module.submodule`); kept in step with the webview catalog by test. */
export const AUTH_TEST_IDS: string[] = AUTH_TEST_MODULES.flatMap(([m, n], i) =>
    Array.from({ length: n }, (_, j) => `${m}.${i + 1}.${j + 1}`)
)
export const authTestsEnabledPreferenceKey = 'authTests.enabled'
export const isAuthTestsPreferenceKey = (key: string) => key === authTestsEnabledPreferenceKey

export const preferenceSchema: Record<string, PreferenceSchema> = {
    autoStart: {
        type: 'boolean',
        default: false,
        description: '%config.autoStart%'
    },
    port: {
        type: 'integer',
        minimum: 0,
        maximum: 65535,
        default: 3606,
        description: '%config.port%'
    },
    'ssl.hosts': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: ['*'],
        description: '%config.ssl.hosts%'
    },
    'ssl.noHosts': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [],
        description: '%config.ssl.noHosts%'
    },
    'ssl.insecureUpstream': {
        type: 'boolean',
        default: true,
        description: '%config.ssl.insecureUpstream%'
    },
    'ssl.noProxy': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [],
        description: '%config.ssl.noProxy%'
    },
    maxEntries: {
        type: 'integer',
        minimum: 100,
        maximum: 10000,
        default: 2000,
        description: '%config.maxEntries%'
    },
    maxBodyKiB: {
        type: 'integer',
        minimum: 0,
        maximum: 4096,
        default: 512,
        description: '%config.maxBodyKiB%'
    },
    maxDecodedBodyKiB: {
        type: 'integer',
        minimum: 1,
        maximum: 65536,
        default: 65536,
        description: '%config.maxDecodedBodyKiB%'
    },
    'terminal.profiles': {
        type: 'array',
        items: {
            type: 'string',
            enum: ['openssl', 'git', 'node', 'python', 'java', 'rust', 'deno', 'grpc']
        },
        default: ['openssl', 'git'],
        description: '%config.terminal.profiles%'
    },
    'mcp.enabled': {
        type: 'boolean',
        default: true,
        description: '%config.mcp.enabled%'
    },
    'mcp.port': {
        type: 'integer',
        minimum: 0,
        maximum: 65535,
        default: 3607,
        description: '%config.mcp.port%'
    },
    'mcp.allowRuleChanges': {
        type: 'boolean',
        default: false,
        description:
            'Let MCP clients create, change and delete rules. Reading rules and continuing paused requests work without it.'
    },
    'mcp.analysisTrigger': {
        type: 'string',
        enum: ['auto', 'manual'],
        default: 'manual',
        description:
            'Send completed captured traffic to MCP analysis automatically or only on demand.'
    },
    'mcp.analysisRequestLimit': {
        type: 'integer',
        minimum: 1,
        maximum: 500,
        default: 15,
        description:
            'Maximum requests per MCP analysis; also limits how many automatic analyses run at once.'
    },
    'mcp.timeoutSeconds': {
        type: 'integer',
        minimum: 1,
        maximum: 600,
        default: 60,
        description: '%config.mcp.timeoutSeconds%'
    },
    'mcp.analysisMode': {
        type: 'string',
        enum: ['off', 'metadata', 'full'],
        default: 'off',
        description: 'Automatically analyze captured traffic with a local LLM.'
    },
    'mcp.analysisScope': {
        type: 'string',
        enum: ['targets', 'all'],
        default: 'targets',
        description: 'Analyze configured targets only or all captured requests.'
    },
    'mcp.llmApiBaseUrl': {
        type: 'string',
        default: 'http://127.0.0.1:9931/v1',
        description: 'OpenAI-compatible API base URL for the local LLM.'
    },
    'grpc.protoFiles': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: ['**/*.proto'],
        description: '%config.grpc.protoFiles%'
    },
    'oob.enabled': {
        type: 'boolean',
        default: false,
        description:
            'Allow an out-of-band (interactsh-client) endpoint for blind SSRF, XXE and similar tests.'
    },
    'oob.autoStart': {
        type: 'boolean',
        default: false,
        description: 'Start interactsh-client when VS Code opens.'
    },
    'oob.server': {
        type: 'string',
        default: '',
        description:
            'Optional custom interactsh server (-server). Leave empty to use interactsh-client defaults.'
    },
    targets: {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [],
        description: 'Target hosts and extensions.'
    },
    'authTests.enabled': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [...AUTH_TEST_IDS],
        description: 'Auth security tests enabled in the Security tests settings tab.'
    },
    'securityTests.bypass403': {
        type: 'boolean',
        default: true,
        description: 'Enable the "Test bypass 401/403" security module for denied requests.'
    },
    'securityTests.bypass403.enabledTests': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [...BYPASS403_SUBMODULES],
        description: 'Bypass 401/403 sub-tests enabled in the Security tests settings tab.'
    },
    'securityTests.waf': {
        type: 'boolean',
        default: true,
        description: 'Enable the "Test bypass WAF" security module for WAF-detected requests.'
    },
    'securityTests.waf.enabledTests': {
        type: 'array',
        items: {
            type: 'string'
        },
        default: [...WAF_SUBMODULES],
        description: 'WAF bypass sub-tests enabled in the Security tests settings tab.'
    },
    'securityTests.delayMs': {
        type: 'integer',
        minimum: 0,
        maximum: 60000,
        default: 0,
        description: 'Delay between automatically generated requests, in ms.'
    },
    'securityTests.jitterMs': {
        type: 'integer',
        minimum: 0,
        maximum: 10000,
        default: 0,
        description:
            'Extra random delay added to each request, in ms (actual = delay + random(0, jitter)). Negative values clamp to 0.'
    },
    'securityTests.maxConcurrent': {
        type: 'integer',
        minimum: 1,
        maximum: 50,
        default: 1,
        description: 'Maximum automated requests in flight at once.'
    },
    'securityTests.rps': {
        type: ['integer', 'null'],
        minimum: 1,
        default: 10,
        description:
            'Maximum automated requests per second; empty disables it. The most restrictive of delay and RPS wins.'
    },
    'securityTests.stopOnFailures': {
        type: ['integer', 'null'],
        minimum: 1,
        default: 10,
        description:
            'Stop after N consecutive failures (5xx, timeout, refused connection); empty disables it.'
    },
    'securityTests.pathDepth': {
        type: 'integer',
        minimum: 1,
        maximum: 5,
        default: 1,
        description:
            'Recursion depth for path wordlist combinations (1 = single level, 2 = two levels, etc.).'
    },
    'securityTests.timeoutMs': {
        type: 'integer',
        minimum: 1000,
        maximum: 120000,
        default: 30000,
        description: 'Default timeout per automated request, in ms.'
    },
    ...Object.fromEntries(
        NOISE_GROUPS.map((group) => [
            noisePreferenceKey(group.id),
            { type: 'boolean', default: true, description: `Hide ${group.en} requests.` }
        ])
    ),
    ...Object.fromEntries(
        NOISE_GROUPS.map((group) => [
            noisePatternsPreferenceKey(group.id),
            {
                type: 'array',
                items: { type: 'string' },
                default: [...group.tokens],
                description: `Patterns enabled for the ${group.en} filter.`
            }
        ])
    ),
    rules: {
        type: 'array',
        default: [],
        markdownDescription: '%config.rules%',
        items: {
            type: 'object',
            required: ['kind'],
            properties: {
                id: {
                    type: 'string'
                },
                enabled: {
                    type: 'boolean',
                    default: true
                },
                name: {
                    type: 'string'
                },
                kind: {
                    type: 'string',
                    enum: [
                        'breakpoint',
                        'rewrite',
                        'mapLocal',
                        'mapRemote',
                        'block',
                        'throttle',
                        'fault'
                    ],
                    enumDescriptions: [
                        '%config.rules.kind.breakpoint%',
                        '%config.rules.kind.rewrite%',
                        '%config.rules.kind.mapLocal%',
                        '%config.rules.kind.mapRemote%',
                        '%config.rules.kind.block%',
                        '%config.rules.kind.throttle%',
                        '%config.rules.kind.fault%'
                    ]
                },
                url: {
                    type: 'string',
                    description: '%config.rules.url%'
                },
                method: {
                    type: 'string',
                    description: '%config.rules.method%'
                },
                match: {
                    type: 'object',
                    description: '%config.rules.match%',
                    additionalProperties: false,
                    properties: {
                        headers: {
                            type: 'object',
                            additionalProperties: {
                                type: 'string'
                            }
                        },
                        query: {
                            type: 'object',
                            additionalProperties: {
                                type: 'string'
                            }
                        },
                        body: {
                            type: 'string'
                        }
                    }
                },
                fault: {
                    type: 'string',
                    enum: ['timeout', 'close'],
                    description: '%config.rules.fault%'
                },
                request: {
                    type: ['boolean', 'object'],
                    description: '%config.rules.request%',
                    properties: {
                        method: {
                            type: 'string'
                        },
                        url: {
                            type: 'object',
                            properties: {
                                pattern: {
                                    type: 'string'
                                },
                                replacement: {
                                    type: 'string'
                                }
                            },
                            required: ['pattern', 'replacement']
                        },
                        status: {
                            type: 'integer',
                            minimum: 100,
                            maximum: 599
                        },
                        headers: {
                            type: 'object',
                            additionalProperties: {
                                type: ['string', 'null']
                            },
                            description: '%config.rules.headers%'
                        },
                        body: {
                            type: 'string'
                        },
                        bodyReplace: {
                            type: 'object',
                            properties: {
                                pattern: {
                                    type: 'string'
                                },
                                replacement: {
                                    type: 'string'
                                }
                            },
                            required: ['pattern', 'replacement']
                        }
                    }
                },
                response: {
                    type: ['boolean', 'object'],
                    description: '%config.rules.response%',
                    properties: {
                        method: {
                            type: 'string'
                        },
                        url: {
                            type: 'object',
                            properties: {
                                pattern: {
                                    type: 'string'
                                },
                                replacement: {
                                    type: 'string'
                                }
                            },
                            required: ['pattern', 'replacement']
                        },
                        status: {
                            type: 'integer',
                            minimum: 100,
                            maximum: 599
                        },
                        headers: {
                            type: 'object',
                            additionalProperties: {
                                type: ['string', 'null']
                            },
                            description: '%config.rules.headers%'
                        },
                        body: {
                            type: 'string'
                        },
                        bodyReplace: {
                            type: 'object',
                            properties: {
                                pattern: {
                                    type: 'string'
                                },
                                replacement: {
                                    type: 'string'
                                }
                            },
                            required: ['pattern', 'replacement']
                        }
                    }
                },
                file: {
                    type: 'string',
                    description: '%config.rules.file%'
                },
                body: {
                    type: 'string',
                    description: '%config.rules.body%'
                },
                status: {
                    type: 'integer',
                    minimum: 100,
                    maximum: 599
                },
                contentType: {
                    type: 'string'
                },
                to: {
                    type: 'string',
                    description: '%config.rules.to%'
                },
                latencyMs: {
                    type: 'integer',
                    minimum: 0
                },
                kbps: {
                    type: 'integer',
                    minimum: 1
                }
            }
        }
    },
    sessions: {
        type: 'array',
        default: [],
        markdownDescription: '%config.sessions%',
        items: {
            type: 'object',
            required: ['name'],
            properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                enabled: { type: 'boolean', default: true },
                hostPatterns: {
                    type: 'array',
                    items: { type: 'string' },
                    default: [],
                    description: '%config.sessions.hostPatterns%'
                },
                headers: {
                    type: 'object',
                    additionalProperties: { type: 'string' },
                    default: {},
                    description: '%config.sessions.headers%'
                }
            }
        }
    },
    'cookies.enabled': {
        type: 'boolean',
        default: true,
        description: '%config.cookies.enabled%'
    },
    'cookies.filter': {
        type: 'array',
        items: { type: 'string' },
        default: [...COOKIE_SUBMODULES],
        description: '%config.cookies.filter%'
    },
    'hiddenHeaders.enabled': {
        type: 'boolean',
        default: false,
        description: '%config.hiddenHeaders.enabled%'
    },
    'hiddenHeaders.list': {
        type: 'string',
        default: DEFAULT_HIDDEN_HEADERS.join(', '),
        markdownDescription: '%config.hiddenHeaders.list%'
    },
    wordlists: {
        type: 'array',
        items: {
            type: 'object',
            properties: {
                path: { type: 'string' },
                words: { type: 'array', items: { type: 'string' } }
            },
            required: ['path', 'words'],
            additionalProperties: false
        },
        default: [],
        description: '%config.wordlists%'
    }
}

export interface PreferenceSchema {
    type: string | string[]
    enumDescriptions?: string[]
    markdownDescription?: string
    default?: unknown
    minimum?: number
    maximum?: number
    enum?: string[]
    items?: PreferenceSchema
    properties?: Record<string, PreferenceSchema>
    additionalProperties?: boolean | PreferenceSchema
    required?: string[]
    description?: string
}
export const preferenceDescriptions: Record<string, { en: string; zh: string }> = {
    autoStart: {
        en: 'Start capture when VS Code opens.',
        zh: 'VS Code 启动时自动开始抓包。'
    },
    port: {
        en: 'Port for the capture proxy. Defaults to 3606. Set to 0 to ask the OS for a free port.',
        zh: '抓包代理的监听端口。默认 3606。设为 0 表示由系统自动分配空闲端口。'
    },
    'ssl.hosts': {
        en: 'Host patterns whose HTTPS traffic is decrypted. Defaults to * (all hosts); an empty list passes all encrypted traffic through. Wildcards are allowed; ! excludes a host. Exclusions take priority.',
        zh: '需要解密 HTTPS 流量的主机模式。默认为 *（所有主机）；留空则透传全部加密流量。支持通配符，! 表示排除，排除规则优先。'
    },
    'ssl.noHosts': {
        en: 'Host patterns whose HTTPS traffic is passed through without decryption (opaque tunnel). Equivalent to a ! pattern in the list above; an exclusion always wins over a match.',
        zh: '不需要解密 HTTPS 流量的主机模式列表（直接走纯 TCP 隧道透传）。与上面列表里的 ! 模式等价；只要命中任一排除规则就不解密。'
    },
    'ssl.insecureUpstream': {
        en: 'Accept any certificate from the upstream server on decrypted connections. Enabled by default so self-signed, expired or hostname-mismatched certificates do not interrupt capture. This skips upstream certificate identity verification; turn it off to enforce validation.',
        zh: '解密连接时接受上游服务器的任意证书。默认开启，避免自签名、过期或域名不匹配的证书中断抓包请求。这会跳过上游证书身份校验；关闭后恢复严格校验。'
    },
    'ssl.noProxy': {
        en: 'Hostnames or domains to bypass proxying (appended to NO_PROXY/no_proxy).',
        zh: '需要绕过代理的主机或域名列表（追加至 NO_PROXY/no_proxy）。'
    },
    maxEntries: {
        en: 'Maximum live transactions kept in memory.',
        zh: '内存中保留的最大请求条数。'
    },
    maxBodyKiB: {
        en: 'Maximum request/response body bytes retained per direction, in KiB. Traffic is forwarded in full; larger bodies are marked truncated.',
        zh: '每个方向保留的请求/响应体上限（KiB）。流量本身完整转发，超出部分标记为已截断。'
    },
    maxDecodedBodyKiB: {
        en: 'Maximum decoded body size for compressed (gzip/deflate/br/zstd) responses, in KiB. Larger decoded bodies are left encoded.',
        zh: '压缩响应体解码后的最大大小（KiB）。超出部分保持编码状态。'
    },
    'terminal.profiles': {
        en: 'Which sets of environment variables every new terminal gets besides the proxy variables (HTTP_PROXY, HTTPS_PROXY, NO_PROXY). Each name stands for the variables a runtime reads to trust the Tapline CA; the resolved variables are listed below. Keep this generic and use "New Captured Terminal" for a runtime-specific terminal.',
        zh: '除代理变量（HTTP_PROXY、HTTPS_PROXY、NO_PROXY）外，每个新终端还要注入哪几组环境变量。每个名称代表某类运行时用来信任 Tapline CA 的一组变量，实际注入的变量见下方列表。建议保持通用，需要特定运行时时用"新建抓包终端"。'
    },
    'cookies.enabled': {
        en: 'Enable cookie handling in captured requests.',
        zh: '在已捕获请求中启用 Cookie 处理。'
    },
    'cookies.filter': {
        en: 'Cookie categories to process.',
        zh: '要处理的 Cookie 类别。'
    },
    'mcp.enabled': {
        en: 'Serve an MCP endpoint (http://127.0.0.1:<port>/mcp) so AI assistants such as Copilot, Claude Code and Cursor can read and replay captured traffic. Disabling it also stops MCP traffic analysis.',
        zh: '提供 MCP 端点（http://127.0.0.1:<端口>/mcp），让 Copilot、Claude Code、Cursor 等 AI 助手读取和重放抓到的流量。关闭后也会停止 MCP 流量分析。'
    },
    'mcp.port': {
        en: 'Loopback port of the MCP endpoint.',
        zh: 'MCP 端点的本地回环端口。'
    },
    'mcp.allowRuleChanges': {
        en: 'Let AI assistants connected over MCP create, change and delete rules (breakpoints, rewrites, map local, map remote, block, throttle). The endpoint has no authentication, and rules change live traffic for every window until removed, so this is off by default. Listing rules and continuing requests held at a breakpoint work without it.',
        zh: '允许通过 MCP 连接的 AI 助手创建、修改和删除规则（断点、改写、映射到本地、映射到远程、拦截、限速）。MCP 端点没有鉴权，规则会改动所有窗口的实时流量直到被删除，因此默认关闭。列出规则和继续停在断点上的请求不受此项限制。'
    },
    'mcp.analysisRequestLimit': {
        en: 'Maximum number of requests per MCP analysis. It also limits how many automatic analyses run at the same time; the client may request fewer rows in one list_requests call.',
        zh: '每次 MCP 分析的请求数上限，同时限制自动分析并发数；客户端可在单次 list_requests 中请求更少的条目。'
    },
    'mcp.timeoutSeconds': {
        en: 'Maximum time in seconds to wait for each local LLM API request during automatic traffic analysis.',
        zh: '自动流量分析期间等待本地 LLM API 每次请求的最长时间（秒）。'
    },
    'mcp.analysisTrigger': {
        en: 'Auto sends each completed captured request to MCP analysis. Manual sends a request only when you run "Analyze with MCP" in the Command Palette on the selected row. Auto still allows manual analysis.',
        zh: '自动会在请求完成后发送到 MCP 分析；手动仅在命令面板对选中行执行“使用 MCP 分析”时发送。自动模式下也可以手动分析。'
    },
    'mcp.analysisMode': {
        en: 'How much of each completed captured request MCP analysis receives. Off disables analysis; metadata includes URLs, status and headers (auth values are redacted); full also includes captured text bodies. Traffic is sent to the configured endpoint.',
        zh: 'MCP 分析接收每个已完成请求的内容范围。关闭表示禁用；元数据包括 URL、状态和请求头（鉴权值会被遮蔽）；完整模式还会发送已捕获的文本正文。流量会发送到配置的端点。'
    },
    'mcp.analysisScope': {
        en: 'Choose whether automatic LLM analysis is limited to requests matching Tapline Targets or includes all captured requests.',
        zh: '选择自动 LLM 分析仅限于匹配 Tapline 目标的请求，还是包含所有已捕获请求。'
    },
    'mcp.llmApiBaseUrl': {
        en: 'OpenAI-compatible API base URL for your local model, for example http://127.0.0.1:9931/v1 (llama serve). The first model returned by /models is used.',
        zh: '本地模型的 OpenAI 兼容 API 基础地址，例如 http://127.0.0.1:9931/v1（llama serve）。将使用 /models 返回的第一个模型。'
    },
    'grpc.protoFiles': {
        en: 'Glob patterns (relative to the workspace) or absolute paths of .proto files used to decode gRPC messages with field names. Without a matching schema, messages are decoded by field number.',
        zh: '用于解码 gRPC 消息的 .proto 文件：相对工作区的 glob 或绝对路径。没有匹配的 schema 时按字段编号解码。'
    },
    'oob.enabled': {
        en: 'Enable the out-of-band endpoint (interactsh-client) for blind SSRF, XXE and similar callbacks. Start or kill it here, or let "Start on startup" run it. Fuzz wordlists replace {{OUT-OF-BAND}} with this URL.',
        zh: '启用带外端点（interactsh-client），用于盲 SSRF、XXE 等回调检测。可在此启动或停止，或由“启动时自动开始”运行。模糊测试词表中的 {{OUT-OF-BAND}} 会替换成该 URL。'
    },
    'oob.autoStart': {
        en: 'Start interactsh-client automatically when VS Code opens. Only used when OOB is enabled.',
        zh: 'VS Code 启动时自动启动 interactsh-client。仅在启用 OOB 时生效。'
    },
    'oob.server': {
        en: 'Optional custom interactsh server (-server). Leave empty to use interactsh-client defaults.',
        zh: '可选的自定义 interactsh 服务器（-server）。留空则使用 interactsh-client 默认服务器。'
    },
    targets: {
        en: 'Hosts and extensions marked as targets in the traffic tree.',
        zh: '在流量树中标记为目标的主机和扩展名。'
    },
    'authTests.enabled': {
        en: 'Auth security tests enabled in the Security tests tab. Every test starts enabled; uncheck a submodule there to disable it.',
        zh: '安全测试页中已启用的身份验证安全测试。所有测试默认启用；在该页取消勾选子模块即可停用。'
    },
    'securityTests.bypass403': {
        en: 'Enable the "Test bypass 401/403" security module for 401/403 responses.',
        zh: '为 401/403 响应启用“测试绕过 401/403”安全模块。'
    },
    'securityTests.bypass403.enabledTests': {
        en: 'Bypass 401/403 sub-tests enabled in the Security tests tab.',
        zh: '安全测试页中已启用的绕过 401/403 子测试。'
    },
    'securityTests.waf': {
        en: 'Enable the "Test bypass WAF" security module for WAF-detected requests.',
        zh: '为 WAF 检测到的请求启用“测试绕过 WAF”安全模块。'
    },
    'securityTests.waf.enabledTests': {
        en: 'WAF bypass sub-tests enabled in the Security tests tab.',
        zh: '安全测试页中已启用的 WAF 绕过子测试。'
    },
    'securityTests.delayMs': {
        en: 'Delay between automatically generated requests, in ms.',
        zh: '延迟自动生成请求之间的时间，毫秒。'
    },
    'securityTests.jitterMs': {
        en: 'Extra random delay added to each request, in ms (actual = delay + random(0, jitter)). Negative values clamp to 0.',
        zh: '每个请求额外增加的随机延迟，毫秒（实际 = delay + random(0, jitter)). 负值会被截断为 0。'
    },
    'securityTests.maxConcurrent': {
        en: 'Maximum automated requests in flight at once.',
        zh: '同时在飞行的自动请求最大数。'
    },
    'securityTests.rps': {
        en: 'Maximum automated requests per second; empty disables it. The most restrictive of delay and RPS wins.',
        zh: '每秒自动请求数上限；留空表示禁用。延迟与 RPS 限制中最严格的生效。'
    },
    'securityTests.stopOnFailures': {
        en: 'Stop after N consecutive failures (5xx, timeout, refused connection); empty disables it.',
        zh: '连续 N 次失败（5xx、超时、连接被拒绝）后停止；留空表示禁用。'
    },
    'securityTests.pathDepth': {
        en: 'Recursion depth for path wordlist combinations (1 = single level, 2 = two levels, etc.).',
        zh: '路径词表组合的递归深度（1 = 单层，2 = 双层，以此类推）。'
    },
    'securityTests.timeoutMs': {
        en: 'Default timeout per automated request, in ms.',
        zh: '每个自动请求的默认超时时间，毫秒。'
    },
    ...Object.fromEntries(
        NOISE_GROUPS.map((group) => [
            noisePreferenceKey(group.id),
            { en: `Hide ${group.en} requests.`, zh: `隐藏${group.zh}请求。` }
        ])
    ),
    rules: {
        en: 'rules',
        zh: 'rules'
    },
    sessions: {
        en: 'Sessions',
        zh: '会话'
    },
    'sessions.hostPatterns': {
        en: 'Host patterns the session applies to (wildcard `*`, `!` to exclude). Empty matches every host.',
        zh: '会话适用的主机模式（通配符 `*`，`!` 排除）。留空匹配全部主机。'
    },
    'sessions.headers': {
        en: 'Headers merged into every captured and replayed request of the session, e.g. Authorization.',
        zh: '合并到该会话每个已捕获和重放请求的头部，例如 Authorization。'
    },
    'hiddenHeaders.enabled': {
        en: 'Hide noisy headers from request/response and fuzzer views (visualization only; capture, sending and storage stay intact).',
        zh: '在请求/响应和模糊测试视图中隐藏常见的噪声请求头（仅视觉隐藏；抓包、发送和存储保持不变）。'
    },
    'hiddenHeaders.list': {
        en: 'Comma-separated header names to hide. `Prefix-*` hides by prefix; without `*` it matches exactly (case-insensitive). Leave empty to hide nothing.',
        zh: '逗号分隔的请求头名称。`Prefix-*` 按前缀隐藏；不带 `*` 时精确匹配（不区分大小写）。留空则不隐藏任何请求头。'
    },
    wordlists: {
        en: 'Custom wordlists for fuzzing. Each wordlist is an object with a path and an array of words.',
        zh: '用于模糊测试的自定义字典。每个字典包含路径和词数组。'
    }
}
