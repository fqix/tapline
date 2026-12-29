import { preferenceDescriptions } from '../../shared/preferences'
import { NOISE_GROUPS, noisePreferenceKey } from '../../shared/noise'

export const settingsCategories = [
    { id: 'general', en: 'General', zh: '常规' },
    { id: 'capture', en: 'HTTP/HTTPS', zh: 'HTTP/HTTPS' },
    { id: 'grpc', en: 'gRPC', zh: 'gRPC' },
    { id: 'oob', en: 'OOB', zh: 'OOB' },
    { id: 'mcp', en: 'MCP', zh: 'MCP' },
    { id: 'fuzzing', en: 'Fuzzing', zh: '模糊测试' },
    { id: 'wordlists', en: 'Wordlists', zh: '字典列表' },
    { id: 'waf', en: 'WAF', zh: 'WAF' },
    { id: 'bypass403', en: '401/403 bypass', zh: '绕过 401/403' },
    { id: 'jwt', en: 'JWT', zh: 'JWT' },
    { id: 'oauth2_oidc', en: 'OAuth 2.0 / OIDC', zh: 'OAuth 2.0 / OIDC' },
    { id: 'saml', en: 'SAML 2.0', zh: 'SAML 2.0' },
    { id: 'wsfed', en: 'WS-Federation', zh: 'WS-Federation' },
    { id: 'cas', en: 'CAS', zh: 'CAS' },
    { id: 'chain', en: 'SSO chain', zh: 'SSO 链' },
    { id: 'common', en: 'Cross-cutting', zh: '通用' },
    { id: 'cookies', en: 'Cookies', zh: 'Cookie' }
] as const
export type SettingsCategory = (typeof settingsCategories)[number]['id']
export const settingsCatalog: Record<
    string,
    { category: SettingsCategory; en: string; zh: string }
> = {
    autoStart: { category: 'general', en: 'Start capture automatically', zh: '自动开始抓包' },
    port: { category: 'capture', en: 'Proxy port', zh: '代理端口' },
    'ssl.hosts': { category: 'capture', en: 'HTTPS host patterns', zh: 'HTTPS 主机匹配规则' },
    'ssl.noHosts': {
        category: 'capture',
        en: 'Bypass HTTPS decryption hosts',
        zh: '不解密的主机模式（纯 TCP 隧道）'
    },
    'ssl.insecureUpstream': {
        category: 'capture',
        en: 'Accept any upstream certificate',
        zh: '接受上游任意证书（不校验）'
    },
    'ssl.noProxy': {
        category: 'capture',
        en: 'Bypass proxy hosts (NO_PROXY)',
        zh: '绕过代理主机（NO_PROXY）'
    },
    maxEntries: { category: 'capture', en: 'Request limit', zh: '请求数量上限' },
    maxBodyKiB: { category: 'capture', en: 'Body size limit (KiB)', zh: '正文大小上限（KiB）' },
    maxDecodedBodyKiB: {
        category: 'capture',
        en: 'Decoded body size limit (KiB)',
        zh: '解码正文大小上限（KiB）'
    },
    'terminal.profiles': {
        category: 'general',
        en: 'Environment variables for new terminals',
        zh: '新终端注入的环境变量'
    },
    wordlists: {
        category: 'wordlists',
        en: 'Custom wordlists for fuzzing',
        zh: '用于模糊测试的自定义字典'
    },
    'mcp.enabled': { category: 'mcp', en: 'Enable MCP server', zh: '启用 MCP 服务' },
    'mcp.port': { category: 'mcp', en: 'MCP port', zh: 'MCP 端口' },
    'mcp.allowRuleChanges': {
        category: 'mcp',
        en: 'Allow MCP rule changes',
        zh: '允许 MCP 修改规则'
    },
    'mcp.analysisTrigger': {
        category: 'mcp',
        en: 'MCP analysis mode',
        zh: 'MCP 分析模式'
    },
    'mcp.analysisRequestLimit': {
        category: 'mcp',
        en: 'Requests per MCP analysis',
        zh: '每次 MCP 分析的请求数'
    },
    'mcp.timeoutSeconds': {
        category: 'mcp',
        en: 'MCP timeout (seconds)',
        zh: 'MCP 超时时间（秒）'
    },
    'mcp.analysisMode': {
        category: 'mcp',
        en: 'Analysis content',
        zh: '分析内容'
    },
    'mcp.analysisScope': {
        category: 'mcp',
        en: 'Analysis scope',
        zh: '分析范围'
    },
    'mcp.llmApiBaseUrl': {
        category: 'mcp',
        en: 'Local LLM API base URL',
        zh: '本地 LLM API 地址'
    },
    'grpc.protoFiles': { category: 'grpc', en: 'Protobuf schemas', zh: 'Protobuf 文件' },
    'oob.enabled': { category: 'oob', en: 'Enable OOB', zh: '启用 OOB' },
    'oob.autoStart': { category: 'oob', en: 'Start on startup', zh: '启动时自动开始' },
    'oob.server': { category: 'oob', en: 'Interactsh server', zh: 'Interactsh 服务器' },
    targets: { category: 'capture', en: 'Target hosts and extensions', zh: '目标主机和扩展名' },
    sessions: { category: 'capture', en: 'Sessions', zh: '会话' },
    'cookies.enabled': {
        category: 'cookies',
        en: 'Enable cookie handling',
        zh: '启用 Cookie 处理'
    },
    'cookies.filter': {
        category: 'cookies',
        en: 'Cookie categories',
        zh: 'Cookie 类别'
    },
    'securityTests.bypass403': {
        category: 'bypass403',
        en: 'Test bypass 401/403',
        zh: '测试绕过 401/403'
    },
    'securityTests.bypass403.enabledTests': {
        category: 'bypass403',
        en: 'Enabled bypass 401/403 sub-tests',
        zh: '启用的绕过 401/403 子测试'
    },
    'securityTests.waf': {
        category: 'waf',
        en: 'Test bypass WAF',
        zh: '测试绕过 WAF'
    },
    'securityTests.waf.enabledTests': {
        category: 'waf',
        en: 'Enabled WAF bypass sub-tests',
        zh: '启用的 WAF 绕过子测试'
    },
    'securityTests.delayMs': {
        category: 'fuzzing',
        en: 'Delay between requests (ms)',
        zh: '延迟请求之间的时间（毫秒）'
    },
    'securityTests.jitterMs': {
        category: 'fuzzing',
        en: 'Jitter (ms)',
        zh: '抖动（毫秒）'
    },
    'securityTests.maxConcurrent': {
        category: 'fuzzing',
        en: 'Max concurrent requests',
        zh: '并发请求上限'
    },
    'securityTests.rps': {
        category: 'fuzzing',
        en: 'RPS limit',
        zh: 'RPS 限制'
    },
    'securityTests.stopOnFailures': {
        category: 'fuzzing',
        en: 'Stop on N consecutive failures',
        zh: '连续 N 次失败后停止'
    },
    'securityTests.pathDepth': {
        category: 'fuzzing',
        en: 'Path wordlist depth',
        zh: '路径词表深度'
    },
    'securityTests.timeoutMs': {
        category: 'fuzzing',
        en: 'Default timeout per request (ms)',
        zh: '默认每个请求的超时时间（毫秒）'
    },
    'hiddenHeaders.enabled': {
        category: 'capture',
        en: 'Hide noisy headers (visualization only)',
        zh: '隐藏噪声请求头（仅显示）'
    },
    'hiddenHeaders.list': {
        category: 'capture',
        en: 'Hidden headers (comma-separated)',
        zh: '隐藏的请求头（逗号分隔）'
    },
    ...Object.fromEntries(
        NOISE_GROUPS.map((group) => [
            noisePreferenceKey(group.id),
            { category: 'capture' as const, en: group.en, zh: group.zh }
        ])
    )
}

/** Match every search term against names, descriptions, keys and category labels. */
export function matchesSetting(key: string, query: string): boolean {
    const item = settingsCatalog[key]
    const category = settingsCategories.find((category) => category.id === item?.category)
    const description = preferenceDescriptions[key]
    const text = [
        key,
        item?.en,
        item?.zh,
        category?.en,
        category?.zh,
        description?.en,
        description?.zh
    ]
        .join(' ')
        .toLowerCase()
    return query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((term) => text.includes(term))
}
