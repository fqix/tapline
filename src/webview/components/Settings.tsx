import {
    matchesSetting,
    settingsCatalog,
    settingsCategories,
    type SettingsCategory
} from '../lib/settingsCatalog'
import { Section } from './Section'
import { useEffect, useState } from 'react'
import {
    preferenceSchema,
    preferenceDescriptions,
    AUTH_TEST_IDS,
    authTestsEnabledPreferenceKey,
    isAuthTestsPreferenceKey
} from '../../shared/preferences'
import { WAF_SUBMODULES, BYPASS403_SUBMODULES } from '../../shared/security'
import { COOKIE_SUBMODULES } from '../../shared/security/auth/cookie'
import { authTests, type AuthTest } from '../lib/authTests'
import { DEFAULT_WORDLISTS } from '../../shared/defaultWordlists'
import {
    captureEnvironment,
    PROFILES,
    profileDescriptions,
    proxyVariables,
    type CaptureTarget,
    type Profile
} from '../../utils/environment'
import {
    isNoisePatternsPreferenceKey,
    NOISE_GROUPS,
    noisePatternsPreferenceKey
} from '../../shared/noise'
import { vscode, uiRequest } from '../lib/vscode'
import type { HostMessage } from '../types/messages'

type VscodeProxy = Extract<HostMessage, { type: 'settings' }>['vscodeProxy']

interface SettingSchema {
    type?: string
    minimum?: number
    maximum?: number
    enum?: string[]
    items?: { enum?: string[] }
    [key: string]: unknown
}

const isProfile = (name: unknown): name is Profile =>
    typeof name === 'string' && (PROFILES as string[]).includes(name)

const MODULE_LABELS: Record<string, string> = {
    jwt: 'JWT',
    oauth2_oidc: 'OAuth 2.0 / OIDC',
    saml: 'SAML 2.0',
    wsfed: 'WS-Federation',
    cas: 'CAS',
    chain: 'SSO chain',
    common: 'Cross-cutting'
}
/** Brief module description shown at the top of each section, before the enable toggle. */
const MODULE_DESCRIPTIONS: Record<string, { en: string; zh: string }> = {
    'security::waf': {
        en: 'Detects WAF-bypass techniques such as header manipulation, encoding tricks, and protocol downgrades.',
        zh: '检测 WAF 绕过技术，如请求头操纵、编码技巧和协议降级。'
    },
    'security::bypass403': {
        en: 'Tests techniques to bypass 401/403 access controls, such as path traversal, method override, and IP spoofing.',
        zh: '测试绕过 401/403 访问控制的技术，如路径遍历、方法覆盖和 IP 欺骗。'
    },
    cookies: {
        en: 'Cookie manipulation attacks such as tampering, prefix confusion, and attribute stripping (HttpOnly, SameSite).',
        zh: 'Cookie 操纵攻击，如篡改、前缀混淆和属性剥离（HttpOnly、SameSite）。'
    },
    jwt: {
        en: 'JWT token attacks such as algorithm confusion, weak secrets, missing validation, and token replay.',
        zh: 'JWT 令牌攻击，如算法混淆、弱密钥、缺失校验和令牌重放。'
    },
    oauth2_oidc: {
        en: 'OAuth 2.0 / OIDC issues such as redirect URI bypass, missing PKCE, weak state, and open redirect.',
        zh: 'OAuth 2.0 / OIDC 问题，如重定向 URI 绕过、缺失 PKCE、弱 state 和开放重定向。'
    },
    saml: {
        en: 'SAML 2.0 attacks such as signature wrapping, assertion replay, and audience bypass.',
        zh: 'SAML 2.0 攻击，如签名包装、断言重放和受众绕过。'
    },
    wsfed: {
        en: 'WS-Federation issues such as token replay, issuer confusion, and audience bypass.',
        zh: 'WS-Federation 问题，如令牌重放、颁发者混淆和受众绕过。'
    },
    cas: {
        en: 'CAS attacks such as ticket replay and service bypass.',
        zh: 'CAS 攻击，如票据重放和服务绕过。'
    },
    chain: {
        en: 'SSO chain attacks that abuse chained identity providers and delegation.',
        zh: 'SSO 链攻击，滥用链式身份提供商和委派。'
    },
    common: {
        en: 'Cross-cutting auth issues such as credential transport and protections shared across modules.',
        zh: '跨模块身份验证问题，如凭据传输和共享的缺失防护。'
    }
}
/** Auth tests grouped by module, in catalog order. */
const authModules: [string, AuthTest[]][] = Object.entries(
    authTests.reduce<Record<string, AuthTest[]>>((acc, t) => {
        ;(acc[t.module] ??= []).push(t)
        return acc
    }, {})
)
const authTestsByModule = new Map(authModules)
const MODULE_OF_CATEGORY: Record<string, string> = {
    jwt: 'jwt',
    oauth2_oidc: 'oauth2_oidc',
    saml: 'saml',
    wsfed: 'wsfed',
    cas: 'cas',
    chain: 'chain',
    common: 'common'
}
/** Settings controlled by a custom section, so the generic group must not repeat them. */
const CUSTOM_CATEGORY_KEYS: Partial<Record<string, string[]>> = {
    waf: ['securityTests.waf', 'securityTests.waf.enabledTests'],
    bypass403: ['securityTests.bypass403', 'securityTests.bypass403.enabledTests'],
    wordlists: ['wordlists'],
    cookies: ['cookies.enabled', 'cookies.filter']
}
const COOKIE_LABELS: Record<string, { en: string; zh: string }> = {
    'cookie.base64-tamper': { en: 'Base64 tamper', zh: 'Base64 篡改' },
    'cookie.base64url-tamper': { en: 'Base64URL tamper', zh: 'Base64URL 篡改' },
    'cookie.hex-tamper': { en: 'Hex tamper', zh: '十六进制篡改' },
    'cookie.url-encoded-tamper': { en: 'URL-encoded tamper', zh: 'URL 编码篡改' },
    'cookie.json-tamper': { en: 'JSON tamper', zh: 'JSON 篡改' },
    'cookie.jwt-in-cookie': { en: 'JWT in cookie', zh: 'Cookie 中的 JWT' },
    'cookie.null-byte': { en: 'Null byte', zh: '空字节' },
    'cookie.truncation': { en: 'Truncation', zh: '截断' },
    'cookie.quoted-string': { en: 'Quoted string', zh: '带引号字符串' },
    'cookie.name-case': { en: 'Name case', zh: '名称大小写' },
    'cookie.signature-strip': { en: 'Signature strip', zh: '签名剥离' },
    'cookie.duplicate-name': { en: 'Duplicate name', zh: '重复名称' },
    'cookie.prefix-confusion': { en: 'Prefix confusion', zh: '前缀混淆' },
    'cookie.httponly-strip': { en: 'HttpOnly strip', zh: 'HttpOnly 剥离' },
    'cookie.samesite-strip': { en: 'SameSite strip', zh: 'SameSite 剥离' },
    'cookie.domain-override': { en: 'Domain override', zh: '域覆盖' },
    'cookie.path-override': { en: 'Path override', zh: '路径覆盖' },
    'cookie.php-serialized': { en: 'PHP serialized', zh: 'PHP 序列化' },
    'cookie.java-serialized': { en: 'Java serialized', zh: 'Java 序列化' }
}
/** Number of selectable submodules shown inside each custom category section. */
const SUBMODULE_COUNT: Record<string, number> = {
    waf: WAF_SUBMODULES.length,
    bypass403: BYPASS403_SUBMODULES.length,
    cookies: COOKIE_SUBMODULES.length
}

/** `NAME=value` rows for one set of profiles, resolved against this machine. */
function VariableTable({ target, profiles }: { target: CaptureTarget; profiles: unknown }) {
    const chosen = Array.isArray(profiles) ? profiles.filter(isProfile) : []
    const env = captureEnvironment(target, chosen)
    const proxy = new Set(Object.keys(proxyVariables(target.port)))
    // While capture is stopped the port is not known yet; show a placeholder for it.
    const show = (value: string) =>
        target.port ? value : value.replace(/(127\.0\.0\.1:|proxyPort=)0\b/g, '$1<port>')
    return (
        <table className="env-table" data-clipboard="">
            <tbody>
                {Object.entries(env).map(([name, value]) => (
                    <tr key={name} className={proxy.has(name) ? 'muted' : ''}>
                        <th>{name}</th>
                        <td>{show(value)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

/**
 * What the terminal profile setting actually injects: the resolved variables for the
 * current selection, plus a legend of what each profile name stands for.
 */
function EnvironmentPreview({
    value,
    target,
    zh
}: {
    value: unknown
    target: CaptureTarget
    zh: boolean
}) {
    return (
        <div className="env-preview">
            <p className="muted">
                {zh ? '当前会注入到每个新终端的变量：' : 'Injected into every new terminal:'}
            </p>
            <VariableTable target={target} profiles={value} />
            <details className="env-legend">
                <summary className="muted">{zh ? '名称对应的变量' : 'What each name adds'}</summary>
                <table className="env-table">
                    <tbody>
                        {PROFILES.map((profile) => (
                            <tr key={profile}>
                                <th>{profile}</th>
                                <td>{profileDescriptions[profile]}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </div>
    )
}

export function Settings({
    onClose,
    onRules,
    initialCategory
}: {
    onClose(): void
    onRules(): void
    initialCategory?: SettingsCategory
}) {
    const zh = document.documentElement.lang.toLowerCase().startsWith('zh')
    const [values, setValues] = useState<Record<string, unknown>>({})
    const [target, setTarget] = useState<CaptureTarget>()
    const [proxy, setProxy] = useState<Extract<HostMessage, { type: 'settings' }>['vscodeProxy']>()
    const [mcp, setMcp] = useState<Extract<HostMessage, { type: 'settings' }>['mcp']>()
    const [oob, setOob] = useState<Extract<HostMessage, { type: 'settings' }>['oob']>()
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const [status, setStatus] = useState('')
    const [pending, setPending] = useState(false)
    const [query, setQuery] = useState('')
    const [category, setCategory] = useState<SettingsCategory>(initialCategory ?? 'general')
    const [selectedExamples, setSelectedExamples] = useState<Record<string, string>>({})
    const locale = zh ? 'zh' : 'en'
    const matches = Object.entries(preferenceSchema).filter(
        ([key]) =>
            key !== 'rules' &&
            !isNoisePatternsPreferenceKey(key) &&
            !isAuthTestsPreferenceKey(key) &&
            matchesSetting(key, query)
    )
    const storedWordlists = Array.isArray(values.wordlists)
        ? (values.wordlists as Array<{ path: string }>)
        : []
    const wordlistCount =
        DEFAULT_WORDLISTS.length +
        storedWordlists.filter((w) => !w.path.startsWith('builtin/')).length
    const enabledAuthTests = new Set(
        values && Array.isArray(values[authTestsEnabledPreferenceKey])
            ? (values[authTestsEnabledPreferenceKey] as string[])
            : AUTH_TEST_IDS
    )
    const visible = query
        ? matches
        : matches.filter(([key]) => {
              return settingsCatalog[key]?.category === category
          })
    // Security Tests list is filtered to the modules detected for the selected request.
    // Security Tests list shows every module regardless of the detected auth mechanism.
    const visibleAuthModules = authModules
    const categories = [...settingsCategories]
    const clearSearch = () => {
        setQuery('')
        setCategory('general')
    }

    useEffect(() => {
        const listener = (event: MessageEvent<HostMessage>) => {
            const message = event.data
            if (message.type !== 'settings') return
            setValues(message.values)
            if (message.target) setTarget(message.target)
            if (message.vscodeProxy) setProxy(message.vscodeProxy)
            if (message.mcp) setMcp(message.mcp)
            if (message.oob) setOob(message.oob)
            if (message.saved || message.error) {
                setPending(false)
                setStatus(
                    message.error ||
                        (message.saved === 'oob'
                            ? message.oob?.running
                                ? zh
                                    ? 'OOB 已启动'
                                    : 'OOB running'
                                : zh
                                  ? 'OOB 已停止'
                                  : 'OOB killed'
                            : zh
                              ? '已保存'
                              : 'Saved')
                )
                if (message.saved)
                    setDrafts((old) => {
                        const next = { ...old }
                        delete next[message.saved!]
                        return next
                    })
            }
        }
        window.addEventListener('message', listener)
        vscode.postMessage({ type: 'loadSettings' })
        return () => window.removeEventListener('message', listener)
    }, [zh])
    const save = (key: string, value: unknown) => {
        setPending(true)
        setStatus(zh ? '正在保存…' : 'Saving…')
        vscode.postMessage({ type: 'saveSetting', key, value })
    }
    return (
        <section className="settings-pane">
            <header className="settings-header">
                <div className="settings-heading">
                    <h2>{zh ? '设置' : 'Settings'}</h2>
                    <button type="button" className="button secondary" onClick={onClose}>
                        {zh ? '关闭' : 'Close'}
                    </button>
                </div>
                <p className="muted">
                    {zh
                        ? '全局保存，所有项目共用；每个窗口独立抓包。'
                        : 'Saved globally for all projects; every window captures on its own.'}
                </p>
                <div className="settings-search">
                    <span className="codicon codicon-search" aria-hidden="true" />
                    <input
                        type="search"
                        aria-label={zh ? '搜索全部设置' : 'Search all settings'}
                        placeholder={
                            zh ? '搜索设置名称或说明…' : 'Search setting names or descriptions…'
                        }
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value)
                        }}
                    />
                    {query && (
                        <button type="button" className="button secondary" onClick={clearSearch}>
                            {zh ? '清除' : 'Clear'}
                        </button>
                    )}
                </div>
            </header>
            <div className="settings-layout">
                <nav className="settings-nav" aria-label={zh ? '设置分类' : 'Settings categories'}>
                    {categories.map((item) => (
                        <button
                            key={item.id}
                            aria-current={category === item.id ? 'page' : undefined}
                            onClick={() => setCategory(item.id)}
                        >
                            <span>{item[locale]}</span>
                            <span className="settings-count">
                                {[
                                    'jwt',
                                    'oauth2_oidc',
                                    'saml',
                                    'wsfed',
                                    'cas',
                                    'chain',
                                    'common'
                                ].includes(item.id)
                                    ? authTestsByModule.get(MODULE_OF_CATEGORY[item.id])!.length
                                    : ['fuzzing', 'waf', 'bypass403', 'cookies'].includes(item.id)
                                      ? (SUBMODULE_COUNT[item.id] ??
                                        Object.values(settingsCatalog).filter(
                                            (v) => v.category === item.id
                                        ).length)
                                      : item.id === 'wordlists'
                                        ? wordlistCount
                                        : matches.filter(
                                              ([key]) => settingsCatalog[key]?.category === item.id
                                          ).length}
                            </span>
                        </button>
                    ))}
                    <button className="settings-rules-link" onClick={onRules}>
                        <span>{zh ? '管理规则' : 'Manage Rules'}</span>
                        <span className="codicon codicon-link-external" aria-hidden="true" />
                    </button>
                </nav>
                <main className="settings-content" key={category}>
                    <div className="settings-section-heading">
                        <h3>{categories.find((item) => item.id === category)?.[locale]}</h3>
                        <span className="muted" role="status">
                            {[
                                'jwt',
                                'oauth2_oidc',
                                'saml',
                                'wsfed',
                                'cas',
                                'chain',
                                'common'
                            ].includes(category)
                                ? authTestsByModule
                                      .get(MODULE_OF_CATEGORY[category])!
                                      .filter((t) => enabledAuthTests.has(t.id)).length +
                                  '/' +
                                  authTestsByModule.get(MODULE_OF_CATEGORY[category])!.length +
                                  (zh ? ' 项已启用' : ' enabled')
                                : ['fuzzing', 'waf', 'bypass403'].includes(category)
                                  ? (SUBMODULE_COUNT[category] ??
                                    Object.values(settingsCatalog).filter(
                                        (v) => v.category === category
                                    ).length)
                                  : category === 'wordlists'
                                    ? wordlistCount
                                    : zh
                                      ? `${visible.length} 项设置`
                                      : `${visible.length} settings`}
                        </span>
                    </div>
                    <p className="settings-save-status" role="status" aria-live="polite">
                        {status}
                    </p>
                    {category === 'oob' && (
                        <div className="settings-mcp">
                            {oob?.running && oob.url ? (
                                <div className="oob-status-row">
                                    <span className="settings-description">
                                        {zh ? 'OOB 客户端 URL' : 'OOB client URL'}:
                                    </span>
                                    <button
                                        type="button"
                                        className="oob-url-copy mono"
                                        title={zh ? '点击复制 OOB URL' : 'Click to copy OOB URL'}
                                        onClick={() => {
                                            vscode.postMessage({ type: 'copy', text: oob.url! })
                                            setStatus(zh ? '已复制 OOB URL' : 'Copied OOB URL')
                                        }}
                                    >
                                        {oob.url}
                                    </button>
                                </div>
                            ) : (
                                <p className="settings-description">
                                    {zh
                                        ? 'OOB 未运行。启用后点启动以运行 interactsh-client。'
                                        : 'OOB is not running. Enable it, then click Start to run interactsh-client.'}
                                </p>
                            )}
                            <div className="settings-proxy-buttons">
                                <button
                                    type="button"
                                    className="button secondary"
                                    disabled={
                                        pending || (!oob?.running && !values?.['oob.enabled'])
                                    }
                                    onClick={() => {
                                        setPending(true)
                                        setStatus(
                                            oob?.running
                                                ? zh
                                                    ? '正在停止 OOB…'
                                                    : 'Killing OOB…'
                                                : zh
                                                  ? '正在启动 interactsh-client…'
                                                  : 'Starting interactsh-client…'
                                        )
                                        vscode.postMessage({
                                            type: oob?.running ? 'oobStop' : 'oobStart'
                                        })
                                    }}
                                >
                                    {oob?.running ? (zh ? '停止' : 'Kill') : zh ? '启动' : 'Start'}
                                </button>
                                {oob?.running && oob.url && (
                                    <button
                                        type="button"
                                        className="button secondary"
                                        onClick={() => {
                                            vscode.postMessage({ type: 'copy', text: oob.url! })
                                            setStatus(zh ? '已复制 OOB URL' : 'Copied OOB URL')
                                        }}
                                    >
                                        {zh ? '复制 URL' : 'Copy URL'}
                                    </button>
                                )}
                            </div>
                            <p className="settings-description muted">
                                {zh
                                    ? '模糊测试词表中的 {{OUT-OF-BAND}} 会替换为该 URL。'
                                    : 'In fuzz wordlists, {{OUT-OF-BAND}} is replaced with this URL.'}
                            </p>
                        </div>
                    )}
                    {category === 'mcp' && (
                        <div className="settings-mcp">
                            <p className="settings-description">
                                {mcp?.url
                                    ? `${zh ? 'MCP 端点' : 'MCP endpoint'}: ${mcp.url}`
                                    : zh
                                      ? 'MCP 服务未运行。启用后启动抓包即可。'
                                      : 'The MCP server is not running. Enable it and start capture.'}
                            </p>
                            <button
                                type="button"
                                className="button secondary"
                                onClick={() => vscode.postMessage({ type: 'openMcp' })}
                            >
                                {zh ? '配置 MCP 服务器…' : 'Configure MCP server…'}
                            </button>
                            <p className="settings-description muted">
                                {zh
                                    ? '打开发送端点的同一对话框：Cursor 一键安装、URL、mcp.json 片段和 Claude Code 命令。'
                                    : 'Opens the same dialog as Tapline: Configure MCP Server…, with the endpoint URL, one-click install for Cursor, an mcp.json snippet and the Claude Code command.'}
                            </p>
                        </div>
                    )}

                    {category === 'waf' && (
                        <SecurityModuleSection
                            module="security::waf"
                            title={zh ? 'WAF' : 'WAF'}
                            masterKey="securityTests.waf"
                            enabledKey="securityTests.waf.enabledTests"
                            tests={WAF_SUBMODULES}
                            labels={WAF_LABELS}
                            values={values ?? {}}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {category === 'bypass403' && (
                        <SecurityModuleSection
                            module="security::bypass403"
                            title={zh ? '绕过 401/403' : '401/403 bypass'}
                            masterKey="securityTests.bypass403"
                            enabledKey="securityTests.bypass403.enabledTests"
                            tests={BYPASS403_SUBMODULES}
                            labels={BYPASS403_LABELS}
                            values={values ?? {}}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {category === 'wordlists' && (
                        <WordlistsSettings
                            values={values ?? {}}
                            drafts={drafts}
                            setDrafts={setDrafts}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {['jwt', 'oauth2_oidc', 'saml', 'wsfed', 'cas', 'chain', 'common'].includes(
                        category
                    ) && (
                        <AuthModuleSection
                            module={MODULE_OF_CATEGORY[category]}
                            tests={authTestsByModule.get(MODULE_OF_CATEGORY[category])!}
                            enabledAuthTests={enabledAuthTests}
                            values={values ?? {}}
                            drafts={drafts}
                            setDrafts={setDrafts}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {category === 'cookies' && (
                        <SecurityModuleSection
                            module="cookies"
                            title={zh ? 'Cookie' : 'Cookies'}
                            masterKey="cookies.enabled"
                            enabledKey="cookies.filter"
                            tests={COOKIE_SUBMODULES}
                            labels={COOKIE_LABELS}
                            values={values ?? {}}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {!values ? (
                        <p className="muted">{zh ? '正在加载设置…' : 'Loading settings…'}</p>
                    ) : (
                        <SettingsCategoryGroup
                            categoryId={category}
                            query={query}
                            title={
                                category === 'fuzzing'
                                    ? undefined
                                    : (settingsCategories.find((c) => c.id === category)?.[
                                          locale
                                      ] ?? category)
                            }
                            visible={visible}
                            values={values}
                            drafts={drafts}
                            setDrafts={setDrafts}
                            save={save}
                            setPending={setPending}
                            pending={pending}
                            zh={zh}
                            locale={locale}
                            selectedExamples={selectedExamples}
                            setSelectedExamples={setSelectedExamples}
                            proxy={proxy}
                            target={target}
                            setStatus={setStatus}
                        />
                    )}
                </main>
            </div>
        </section>
    )
}
function AuthModuleSection({
    module,
    tests,
    enabledAuthTests,
    values,
    drafts,
    setDrafts,
    save,
    pending,
    zh
}: {
    module: string
    tests: AuthTest[]
    enabledAuthTests: Set<string>
    values: Record<string, unknown>
    drafts: Record<string, string>
    setDrafts: (drafts: Record<string, string>) => void
    save: (key: string, value: unknown) => void
    pending: boolean
    zh: boolean
}) {
    const enabledCount = tests.filter((t) => enabledAuthTests.has(t.id)).length
    const label = MODULE_LABELS[module] ?? module
    const toggleModule = (on: boolean) => {
        const next = new Set(enabledAuthTests)
        for (const t of tests) on ? next.add(t.id) : next.delete(t.id)
        save(authTestsEnabledPreferenceKey, [...next])
    }
    return (
        <div className="settings-field">
            <label htmlFor={`auth-module-${module}`}>
                {zh ? '模块' : 'Module'} — {module} ({label})
            </label>
            <p className="settings-description muted">
                {zh
                    ? `${enabledCount}/${tests.length} 项已启用`
                    : `${enabledCount}/${tests.length} enabled`}
            </p>
            <p className="settings-description muted">
                {MODULE_DESCRIPTIONS[module]?.[zh ? 'zh' : 'en'] ?? ''}
            </p>
            <input
                id={`auth-module-${module}`}
                type="checkbox"
                aria-label={zh ? `启用 ${module} 的全部测试` : `Enable all ${module} tests`}
                checked={enabledCount === tests.length}
                ref={(element) => {
                    if (element)
                        element.indeterminate = enabledCount > 0 && enabledCount < tests.length
                }}
                disabled={pending}
                onChange={(e) => toggleModule(e.target.checked)}
            />
            <div className="settings-examples">
                <div className="settings-example-list">
                    {tests.map((t) => (
                        <div className="settings-example-item" key={t.id}>
                            <input
                                type="checkbox"
                                checked={enabledAuthTests.has(t.id)}
                                disabled={pending}
                                aria-label={zh ? `启用 ${t.title}` : `Enable ${t.title}`}
                                title={AUTH_TEST_DESCRIPTIONS[t.id]?.[zh ? 'zh' : 'en']}
                                onChange={(e) => {
                                    const next = new Set(enabledAuthTests)
                                    if (e.target.checked) next.add(t.id)
                                    else next.delete(t.id)
                                    save(authTestsEnabledPreferenceKey, [...next])
                                }}
                            />
                            <span className="settings-example">{t.title}</span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}

function SettingItem({
    settingKey,
    schema,
    values,
    drafts,
    setDrafts,
    save,
    setPending,
    pending,
    zh,
    locale,
    selectedExamples,
    setSelectedExamples,
    proxy,
    target,
    setStatus
}: {
    settingKey: string
    schema: SettingSchema
    values: Record<string, unknown>
    drafts: Record<string, string>
    setDrafts: (drafts: Record<string, string>) => void
    save: (key: string, value: unknown) => void
    setPending: (pending: boolean) => void
    pending: boolean
    zh: boolean
    locale: 'en' | 'zh'
    selectedExamples: Record<string, string>
    setSelectedExamples: React.Dispatch<React.SetStateAction<Record<string, string>>>
    proxy: VscodeProxy
    target?: CaptureTarget
    setStatus: (s: string) => void
}) {
    const value = values[settingKey]
    const description = preferenceDescriptions[settingKey]?.[locale] ?? ''
    const noiseGroup = settingKey.startsWith('filter.')
        ? NOISE_GROUPS.find((group) => settingKey === `filter.${group.id}`)
        : undefined
    const patternsKey = noiseGroup ? noisePatternsPreferenceKey(noiseGroup.id) : undefined
    const enabledPatterns = new Set(
        noiseGroup
            ? (Array.isArray(values[patternsKey!])
                  ? (values[patternsKey!] as string[])
                  : Boolean(value)
                    ? noiseGroup.tokens
                    : []
              ).filter((token) => noiseGroup.tokens.includes(token))
            : []
    )
    const selectedExample = noiseGroup ? selectedExamples[noiseGroup.id] : undefined
    const text =
        drafts[settingKey] ??
        (schema.type === 'array'
            ? ((value as string[]) ?? []).join('\n')
            : schema.type === 'object'
              ? JSON.stringify(value, null, 2)
              : String(value))
    return (
        <div className="settings-field" key={settingKey}>
            <label htmlFor={`setting-${settingKey}`}>
                {settingsCatalog[settingKey]?.[locale] ?? settingKey}
            </label>
            <p className="settings-description muted" id={`description-${settingKey}`}>
                {description}
            </p>
            {noiseGroup ? (
                <input
                    id={`setting-${settingKey}`}
                    aria-describedby={`description-${settingKey}`}
                    type="checkbox"
                    checked={enabledPatterns.size === noiseGroup.tokens.length}
                    ref={(element) => {
                        if (element)
                            element.indeterminate =
                                enabledPatterns.size > 0 &&
                                enabledPatterns.size < noiseGroup.tokens.length
                    }}
                    disabled={pending}
                    onChange={(e) =>
                        save(patternsKey!, e.target.checked ? [...noiseGroup.tokens] : [])
                    }
                />
            ) : schema.type === 'boolean' ? (
                <input
                    id={`setting-${settingKey}`}
                    aria-describedby={`description-${settingKey}`}
                    type="checkbox"
                    checked={Boolean(value)}
                    disabled={pending}
                    onChange={(e) => save(settingKey, e.target.checked)}
                />
            ) : (
                <>
                    {schema.enum ? (
                        <select
                            id={`setting-${settingKey}`}
                            aria-describedby={`description-${settingKey}`}
                            value={String(value)}
                            disabled={pending}
                            onChange={(e) => save(settingKey, e.target.value)}
                        >
                            {schema.enum.map((option) => (
                                <option key={option} value={option}>
                                    {settingKey === 'mcp.analysisTrigger'
                                        ? option === 'auto'
                                            ? zh
                                                ? '自动'
                                                : 'Auto'
                                            : zh
                                              ? '手动'
                                              : 'Manual'
                                        : settingKey === 'mcp.analysisMode'
                                          ? option === 'off'
                                              ? zh
                                                  ? '关闭'
                                                  : 'Off'
                                              : option === 'metadata'
                                                ? zh
                                                    ? '元数据和请求头'
                                                    : 'Metadata and headers'
                                                : zh
                                                  ? '完整请求和响应'
                                                  : 'Full request and response'
                                          : settingKey === 'mcp.analysisScope'
                                            ? option === 'targets'
                                                ? zh
                                                    ? '仅目标'
                                                    : 'Targets'
                                                : zh
                                                  ? '全部请求'
                                                  : 'All'
                                            : option}
                                </option>
                            ))}
                        </select>
                    ) : schema.type === 'integer' ? (
                        <input
                            id={`setting-${settingKey}`}
                            aria-describedby={`description-${settingKey}`}
                            type="number"
                            min={schema.minimum}
                            max={schema.maximum}
                            value={text}
                            onChange={(e) =>
                                setDrafts({
                                    ...drafts,
                                    [settingKey]: e.target.value
                                })
                            }
                        />
                    ) : schema.type === 'string' ? (
                        <>
                            <input
                                id={`setting-${settingKey}`}
                                aria-describedby={`description-${settingKey}`}
                                type="text"
                                placeholder={
                                    settingKey === 'hiddenHeaders.list'
                                        ? 'User-Agent, Sec-Fetch-*, Sec-Ch-Ua-*'
                                        : undefined
                                }
                                value={text}
                                disabled={pending}
                                onChange={(e) =>
                                    setDrafts({
                                        ...drafts,
                                        [settingKey]: e.target.value
                                    })
                                }
                            />
                            {settingKey === 'hiddenHeaders.list' && (
                                <small className="muted">
                                    {zh
                                        ? '使用 Prefix-* 按前缀匹配；否则精确匹配（不区分大小写）。留空则不隐藏任何请求头。'
                                        : 'Use Prefix-* for prefix matching; otherwise exact (case-insensitive). Empty hides nothing.'}
                                </small>
                            )}
                        </>
                    ) : (
                        <textarea
                            id={`setting-${settingKey}`}
                            aria-describedby={`description-${settingKey}`}
                            rows={schema.type === 'object' ? 12 : 3}
                            value={text}
                            onChange={(e) =>
                                setDrafts({
                                    ...drafts,
                                    [settingKey]: e.target.value
                                })
                            }
                        />
                    )}
                    {schema.type === 'array' && (
                        <small className="muted">
                            {zh ? '每行一项' : 'One item per line'}
                            {schema.items?.enum ? `: ${schema.items.enum.join(', ')}` : ''}
                        </small>
                    )}
                    {target && settingKey === 'terminal.profiles' && (
                        <EnvironmentPreview value={value} target={target} zh={zh} />
                    )}
                    <button
                        type="button"
                        className="button"
                        disabled={pending || drafts[settingKey] === undefined}
                        onClick={() => {
                            try {
                                const types = Array.isArray(schema.type)
                                    ? schema.type
                                    : [schema.type]
                                const parsed = types.includes('integer')
                                    ? text.trim() === ''
                                        ? types.includes('null')
                                            ? null
                                            : NaN
                                        : Number(text)
                                    : types.includes('string')
                                      ? text.trim()
                                      : types.includes('array')
                                        ? text
                                              .split('\n')
                                              .map((s) => s.trim())
                                              .filter(Boolean)
                                        : JSON.parse(text)
                                save(settingKey, parsed)
                            } catch {
                                setStatus(zh ? '请输入有效 JSON' : 'Enter valid JSON')
                            }
                        }}
                    >
                        {zh ? '保存' : 'Save'}
                    </button>
                </>
            )}
            {noiseGroup && (
                <div className="settings-examples">
                    <small className="muted">
                        {zh ? '匹配的域名和扩展名示例' : 'Matching host and extension examples'}
                    </small>
                    <div className="settings-example-list">
                        {noiseGroup.tokens.map((token) => (
                            <div className="settings-example-item" key={token}>
                                <input
                                    type="checkbox"
                                    checked={enabledPatterns.has(token)}
                                    disabled={pending}
                                    aria-label={zh ? `启用 ${token}` : `Enable ${token}`}
                                    onChange={(e) => {
                                        const next = new Set(enabledPatterns)
                                        if (e.target.checked) next.add(token)
                                        else next.delete(token)
                                        save(patternsKey!, [...next])
                                    }}
                                />
                                <button
                                    type="button"
                                    className="settings-example"
                                    aria-expanded={selectedExample === token}
                                    aria-controls={`filter-example-${noiseGroup.id}`}
                                    onClick={() =>
                                        setSelectedExamples((previous) => ({
                                            ...previous,
                                            [noiseGroup.id]:
                                                previous[noiseGroup.id] === token ? '' : token
                                        }))
                                    }
                                >
                                    {token}
                                </button>
                            </div>
                        ))}
                    </div>
                    <p
                        className="settings-example-match muted"
                        id={`filter-example-${noiseGroup.id}`}
                        aria-live="polite"
                    >
                        {selectedExample
                            ? `${zh ? '示例请求' : 'Example request'}: ${sampleRequest(selectedExample)} — ${
                                  enabledPatterns.has(selectedExample)
                                      ? zh
                                          ? '启用此过滤器时会隐藏'
                                          : 'hidden while this filter is enabled'
                                      : zh
                                        ? '停用此过滤器时会显示'
                                        : 'shown while this filter is disabled'
                              }`
                            : zh
                              ? '点击示例查看会被匹配的请求。'
                              : 'Click an example to see a request it matches.'}
                    </p>
                </div>
            )}
            {settingKey === 'port' && (
                <div className="settings-proxy-actions">
                    <p className="muted">
                        {zh
                            ? 'VS Code 用户级代理，影响共用用户配置的窗口。跟随当前抓包端口，停止或退出时恢复原用户设置。移除仅清除用户级覆盖。HTTPS 解密需要信任 Tapline 根证书。'
                            : 'VS Code user proxy, shared by windows using this profile. Follows the live capture port and restores the previous user setting on stop or exit. Remove clears only the user override. HTTPS decryption requires trusting the Tapline root certificate.'}
                    </p>
                    <p className="muted">
                        {proxy?.canSet
                            ? `http://127.0.0.1:${target?.port}`
                            : zh
                              ? '请先开始抓包'
                              : 'Start capture first'}
                        {' · '}
                        {proxy?.configured
                            ? zh
                                ? '已配置用户代理'
                                : 'User proxy configured'
                            : zh
                              ? '未配置用户代理'
                              : 'No user proxy configured'}
                    </p>
                    <p className="muted">
                        {zh ? '生效代理' : 'Effective proxy'}:{' '}
                        {proxy?.effective || (zh ? '默认 / 系统' : 'Default / system')}
                        {' · '}
                        {proxy?.scope === 'user'
                            ? zh
                                ? '用户级'
                                : 'User'
                            : zh
                              ? '工作区覆盖；请在工作区设置中修改'
                              : 'Workspace override; edit in workspace settings'}
                        {proxy?.effective &&
                            !proxy.matches &&
                            (zh ? ' · 与当前抓包端口不同' : ' · Differs from current capture port')}
                    </p>
                    <div className="settings-proxy-buttons" aria-busy={pending}>
                        <button
                            type="button"
                            className="button"
                            disabled={pending || !proxy?.canSet}
                            onClick={() => {
                                setPending(true)
                                setStatus(zh ? '正在设置代理…' : 'Setting proxy…')
                                vscode.postMessage({
                                    type: 'setVSCodeProxy'
                                })
                            }}
                        >
                            {zh ? '设置 VS Code 代理' : 'Set VS Code proxy'}
                        </button>
                        <button
                            type="button"
                            className="button secondary"
                            disabled={pending || !proxy?.configured}
                            onClick={() => {
                                setPending(true)
                                setStatus(zh ? '正在移除代理…' : 'Removing proxy…')
                                vscode.postMessage({
                                    type: 'removeVSCodeProxy'
                                })
                            }}
                        >
                            {zh ? '移除用户级代理' : 'Remove user proxy'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}

function SettingsCategoryGroup({
    categoryId,
    query,
    title,
    visible,
    values,
    drafts,
    setDrafts,
    save,
    setPending,
    pending,
    zh,
    locale,
    selectedExamples,
    setSelectedExamples,
    proxy,
    target,
    setStatus
}: {
    categoryId: string
    query: string
    title?: string
    visible: [string, unknown][]
    values: Record<string, unknown>
    drafts: Record<string, string>
    setDrafts: (drafts: Record<string, string>) => void
    save: (key: string, value: unknown) => void
    setPending: (pending: boolean) => void
    pending: boolean
    zh: boolean
    locale: 'en' | 'zh'
    selectedExamples: Record<string, string>
    setSelectedExamples: React.Dispatch<React.SetStateAction<Record<string, string>>>
    proxy: VscodeProxy
    target?: CaptureTarget
    setStatus: (s: string) => void
}) {
    const customKeys = CUSTOM_CATEGORY_KEYS[categoryId] ?? []
    const groupVisible = visible.filter(([k]) => {
        if (query) return !customKeys.includes(k)
        return settingsCatalog[k]?.category === categoryId && !customKeys.includes(k)
    })
    if (!groupVisible.length) {
        if (query)
            return (
                <div className="settings-category-group">
                    <p className="muted">{zh ? '没有匹配的设置' : 'No matching settings'}</p>
                </div>
            )
        return null
    }
    const items = groupVisible.map(([key, schema]) => (
        <SettingItem
            key={key}
            settingKey={key}
            schema={schema as SettingSchema}
            values={values}
            drafts={drafts}
            setDrafts={setDrafts}
            save={save}
            setPending={setPending}
            pending={pending}
            zh={zh}
            locale={locale}
            selectedExamples={selectedExamples}
            setSelectedExamples={setSelectedExamples}
            proxy={proxy}
            target={target}
            setStatus={setStatus}
        />
    ))
    // No title means the pane heading already names the category; render bare.
    if (!title) return <>{items}</>
    return (
        <div className="settings-category-group">
            <h4 className="settings-category-title">{title}</h4>
            {items}
        </div>
    )
}

function sampleRequest(token: string): string {
    if (token.startsWith('.')) return `https://example.com/assets/sample${token}`
    const host = token.startsWith('*.') ? `api.${token.slice(2)}` : token
    return `https://${host}/resource`
}

function WordlistsSettings({
    values,
    drafts,
    setDrafts,
    save,
    pending,
    zh
}: {
    values: Record<string, unknown>
    drafts: Record<string, string>
    setDrafts: (drafts: Record<string, string>) => void
    save: (key: string, value: unknown) => void
    pending: boolean
    zh: boolean
}) {
    const wordlists = (values.wordlists as Array<{ path: string; words: string[] }>) ?? []
    const stored = new Map(wordlists.map((w) => [w.path, w.words]))
    const customWordlists = wordlists.filter((w) => isCustom(w.path))
    const builtinWordlists = DEFAULT_WORDLISTS.map((wl) => ({
        ...wl,
        words: stored.get(wl.path) ?? wl.words
    }))

    const [selected, setSelected] = useState<string | undefined>(undefined)
    const [newName, setNewName] = useState('')

    function isCustom(path: string) {
        return !path.startsWith('builtin/')
    }

    const removeWordlist = (path: string) => {
        const newWordlists = wordlists.filter((w) => w.path !== path)
        save('wordlists', newWordlists)
    }

    const updateWordlist = (path: string, words: string[]) => {
        if (path.startsWith('builtin/')) return // built-ins are read-only; saveWordlists filters them out
        const existing = wordlists.find((w) => w.path === path)
        const newWordlists = existing
            ? wordlists.map((w) => (w.path === path ? { ...w, words } : w))
            : [...wordlists, { path, words }]
        save('wordlists', newWordlists)
    }

    const resetWordlists = async () => {
        if (
            !(await uiRequest(
                'confirm',
                zh ? '确定要重置所有字典为默认值吗？' : 'Reset all wordlists to defaults?'
            ))
        )
            return
        save('wordlists', DEFAULT_WORDLISTS)
    }

    const editorText = selected
        ? typeof drafts[`wordlists:${selected}`] === 'string'
            ? (drafts[`wordlists:${selected}`] as string)
            : (stored.get(selected) ?? []).join('\n')
        : ''
    const isBuiltin = selected ? selected.startsWith('builtin/') : false

    const saveSelected = () => {
        if (!selected) return
        const words = editorText.split('\n').filter(Boolean)
        if (isCustom(selected)) {
            updateWordlist(selected, words)
            const next = { ...drafts }
            delete next[`wordlists:${selected}`]
            setDrafts(next)
        }
        setSelected(undefined)
    }

    const cancelSelected = () => {
        if (!selected) return
        const next = { ...drafts }
        delete next[`wordlists:${selected}`]
        setDrafts(next)
        setSelected(undefined)
    }

    const createWordlist = () => {
        const name = newName.trim()
        if (!name) return
        const path = `custom/${name.replace(/\s+/g, '-').toLowerCase()}.txt`
        if (wordlists.some((w) => w.path === path)) return
        const newWordlists = [...wordlists, { path, words: [] }]
        save('wordlists', newWordlists)
        setNewName('')
        setSelected(path)
    }

    return (
        <div style={{ display: 'flex', gap: '16px', height: '100%', minHeight: 0 }}>
            <aside
                style={{
                    flex: 1,
                    minWidth: 0,
                    overflowY: 'auto',
                    borderRight: '1px solid var(--border)',
                    padding: '0 12px 12px 0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                }}
            >
                <h4
                    style={{
                        margin: '0 0 6px 0',
                        fontSize: 'var(--font-size-small)',
                        fontWeight: '600',
                        color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                        textTransform: 'uppercase',
                        letterSpacing: '0.2px'
                    }}
                >
                    {zh ? 'Diccionarios integrados' : 'Built-in wordlists'}
                </h4>
                <ul
                    style={{
                        listStyle: 'none',
                        padding: 0,
                        margin: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px'
                    }}
                >
                    {builtinWordlists.map((wl) => (
                        <li
                            key={wl.path}
                            style={{
                                padding: '6px 8px',
                                borderRadius: 'var(--radius)',
                                cursor: 'pointer',
                                fontSize: 'var(--font-size-small)',
                                border:
                                    selected === wl.path
                                        ? '1px solid var(--vscode-focusBorder)'
                                        : '1px solid transparent',
                                background:
                                    selected === wl.path
                                        ? 'var(--vscode-list-activeSelectionBackground, var(--vscode-selectionBackground))'
                                        : 'transparent',
                                color:
                                    selected === wl.path
                                        ? 'var(--vscode-list-activeSelectionForeground, var(--vscode-selectionForeground))'
                                        : 'var(--vscode-foreground)'
                            }}
                            onClick={() => {
                                setSelected(wl.path)
                                setNewName('')
                            }}
                        >
                            {wl.path}
                            <span
                                style={{
                                    color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                                    fontSize: 'var(--font-size-small)',
                                    marginLeft: '6px'
                                }}
                            >
                                ({wl.words.length} {zh ? 'cargas' : 'payloads'})
                            </span>
                        </li>
                    ))}
                </ul>
                <h4
                    style={{
                        margin: '0 0 6px 0',
                        fontSize: 'var(--font-size-small)',
                        fontWeight: '600',
                        color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                        textTransform: 'uppercase',
                        letterSpacing: '0.2px'
                    }}
                >
                    {zh ? 'Diccionarios personalizados' : 'Custom wordlists'}
                </h4>
                <ul
                    style={{
                        listStyle: 'none',
                        padding: 0,
                        margin: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px'
                    }}
                >
                    {customWordlists.map((wl) => (
                        <li
                            key={wl.path}
                            style={{ display: 'flex', gap: '6px', alignItems: 'center' }}
                        >
                            <span
                                style={{
                                    flex: 1,
                                    cursor: 'pointer',
                                    fontSize: 'var(--font-size-small)',
                                    padding: '4px 6px',
                                    borderRadius: 'var(--radius)',
                                    border:
                                        selected === wl.path
                                            ? '1px solid var(--vscode-focusBorder)'
                                            : '1px solid transparent',
                                    background:
                                        selected === wl.path
                                            ? 'var(--vscode-list-activeSelectionBackground, var(--vscode-selectionBackground))'
                                            : 'transparent',
                                    color:
                                        selected === wl.path
                                            ? 'var(--vscode-list-activeSelectionForeground, var(--vscode-selectionForeground))'
                                            : 'var(--vscode-foreground)'
                                }}
                                onClick={() => setSelected(wl.path)}
                            >
                                {wl.path}
                            </span>
                            <button
                                type="button"
                                style={{
                                    padding: '2px 6px',
                                    fontSize: 'var(--font-size-small)',
                                    cursor: 'pointer',
                                    background: 'transparent',
                                    border: '1px solid var(--border)',
                                    borderRadius: 'var(--radius)',
                                    color: 'var(--vscode-foreground)'
                                }}
                                onClick={() => removeWordlist(wl.path)}
                            >
                                ×
                            </button>
                        </li>
                    ))}
                    {customWordlists.length === 0 && (
                        <p
                            style={{
                                fontSize: 'var(--font-size-small)',
                                color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                                margin: 0
                            }}
                        >
                            {zh ? 'Ninguno' : 'None'}
                        </p>
                    )}
                </ul>
            </aside>
            <main
                style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    padding: '0 0 0 16px'
                }}
            >
                <div
                    style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}
                >
                    <input
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder={zh ? 'Nombre del nuevo diccionario' : 'New wordlist name'}
                        style={{
                            flex: 1,
                            minWidth: 140,
                            padding: '6px 8px',
                            fontSize: 'var(--font-size-small)',
                            border: '1px solid var(--border)',
                            borderRadius: 'var(--radius)'
                        }}
                    />
                    <button
                        type="button"
                        disabled={!newName.trim() || pending}
                        onClick={createWordlist}
                        style={{ padding: '6px 10px', fontSize: 'var(--font-size-small)' }}
                    >
                        {zh ? 'Crear' : 'Create'}
                    </button>
                </div>
                {selected ? (
                    <>
                        <textarea
                            value={editorText}
                            onChange={(e) =>
                                setDrafts({
                                    ...drafts,
                                    [`wordlists:${selected}`]: e.target.value
                                })
                            }
                            style={{
                                flex: 1,
                                minHeight: 300,
                                fontFamily: 'var(--vscode-editor-font-family, monospace)',
                                fontSize: 'var(--vscode-editor-font-size, 12px)',
                                lineHeight: 1.5,
                                padding: '8px',
                                border: '1px solid var(--border)',
                                borderRadius: 'var(--radius)',
                                resize: 'vertical'
                            }}
                            disabled={pending}
                            spellCheck={false}
                        />
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                disabled={isBuiltin || pending}
                                onClick={saveSelected}
                                style={{ padding: '6px 12px', fontSize: 'var(--font-size-small)' }}
                            >
                                {zh ? 'Guardar' : 'Save'}
                            </button>
                            <button
                                type="button"
                                className="button secondary"
                                disabled={pending}
                                onClick={cancelSelected}
                                style={{ padding: '6px 12px', fontSize: 'var(--font-size-small)' }}
                            >
                                {zh ? 'Cancelar' : 'Cancel'}
                            </button>
                            <button
                                type="button"
                                className="button secondary"
                                disabled={pending}
                                onClick={resetWordlists}
                                style={{ padding: '6px 12px', fontSize: 'var(--font-size-small)' }}
                            >
                                {zh ? 'Reestablecer a predeterminados' : 'Reset to defaults'}
                            </button>
                        </div>
                        <p
                            style={{
                                fontSize: 'var(--font-size-small)',
                                color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                                margin: '6px 0 0 0'
                            }}
                        >
                            {zh
                                ? 'Los diccionarios integrados son de solo lectura.'
                                : 'Built-in wordlists are read-only.'}
                        </p>
                    </>
                ) : (
                    <p
                        style={{
                            fontSize: 'var(--font-size-small)',
                            color: 'var(--vscode-descriptionForeground, var(--vscode-description-foreground))',
                            margin: 0
                        }}
                    >
                        {zh
                            ? 'Selecciona un diccionario integrado para cargar sus cargas.'
                            : 'Select a built-in wordlist to load its payloads.'}
                    </p>
                )}
            </main>
        </div>
    )
}

const WAF_LABELS: Record<string, { en: string; zh: string }> = {
    'security::waf.padding': { en: 'Body / param padding', zh: 'Body / 参数填充' },
    'security::waf.headers': { en: 'Extra / duplicate headers', zh: '额外 / 重复请求头' },
    'security::waf.content-type': { en: 'Content-type switch', zh: 'Content-Type 切换' },
    'security::waf.transfer-encoding': {
        en: 'Transfer-encoding / smuggling',
        zh: '传输编码 / 走私'
    },
    'security::waf.encoding': { en: 'Query / path encoding', zh: '查询 / 路径编码' },
    'security::waf.protocol': { en: 'Protocol downgrade', zh: '协议降级' }
}
const BYPASS403_LABELS: Record<string, { en: string; zh: string }> = {
    'security::bypass403.path': { en: 'Path traversal', zh: '路径遍历' },
    'security::bypass403.method': { en: 'Method override', zh: '方法覆盖' },
    'security::bypass403.header': { en: 'Header injection', zh: '请求头注入' },
    'security::bypass403.ip': { en: 'Client IP spoof', zh: '客户端 IP 欺骗' },
    'security::bypass403.host': { en: 'Host override', zh: 'Host 覆盖' },
    'security::bypass403.encoding': { en: 'Encoding tricks', zh: '编码技巧' },
    'security::bypass403.case': { en: 'Case variation', zh: '大小写变体' },
    'security::bypass403.original': { en: 'Original request', zh: '原始请求' }
}
/** Hover descriptions for SecurityModuleSection submodules. */
const SUBMODULE_DESCRIPTIONS: Record<string, { en: string; zh: string }> = {
    'security::waf.padding': {
        en: 'Adds body or parameter padding to confuse WAF length checks.',
        zh: '添加正文或参数填充，干扰 WAF 长度检查。'
    },
    'security::waf.headers': {
        en: 'Adds extra or duplicate headers to bypass header-based rules.',
        zh: '添加额外或重复的请求头，绕过基于请求头的规则。'
    },
    'security::waf.content-type': {
        en: 'Switches Content-Type to confuse WAF parsing.',
        zh: '切换 Content-Type，混淆 WAF 解析。'
    },
    'security::waf.transfer-encoding': {
        en: 'Exploits Transfer-Encoding to perform request smuggling.',
        zh: '利用传输编码进行请求走私。'
    },
    'security::waf.encoding': {
        en: 'Encodes query or path to evade pattern matching.',
        zh: '编码查询或路径，规避模式匹配。'
    },
    'security::waf.protocol': {
        en: 'Downgrades the protocol to weaken security controls.',
        zh: '降级协议，削弱安全控制。'
    },
    'security::bypass403.path': {
        en: 'Uses path traversal to reach restricted resources.',
        zh: '使用路径遍历访问受限资源。'
    },
    'security::bypass403.method': {
        en: 'Overrides the HTTP method to bypass method-based controls.',
        zh: '覆盖 HTTP 方法，绕过基于方法的控制。'
    },
    'security::bypass403.header': {
        en: 'Injects headers to spoof identity or bypass rules.',
        zh: '注入请求头，伪造身份或绕过规则。'
    },
    'security::bypass403.ip': {
        en: 'Spoofs the client IP to bypass IP-based restrictions.',
        zh: '伪造客户端 IP，绕过基于 IP 的限制。'
    },
    'security::bypass403.host': {
        en: 'Overrides the Host header to confuse routing.',
        zh: '覆盖 Host 请求头，混淆路由。'
    },
    'security::bypass403.encoding': {
        en: 'Uses encoding tricks to evade detection.',
        zh: '使用编码技巧规避检测。'
    },
    'security::bypass403.case': {
        en: 'Varies case to evade case-sensitive matching.',
        zh: '改变大小写，规避区分大小写的匹配。'
    },
    'security::bypass403.original': {
        en: 'Sends the original unmodified request as a baseline.',
        zh: '发送未修改的原始请求作为基线。'
    },
    'cookie.base64-tamper': {
        en: 'Tamper with Base64-encoded cookie values.',
        zh: '篡改 Base64 编码的 Cookie 值。'
    },
    'cookie.base64url-tamper': {
        en: 'Tamper with Base64URL-encoded cookie values.',
        zh: '篡改 Base64URL 编码的 Cookie 值。'
    },
    'cookie.hex-tamper': {
        en: 'Tamper with hex-encoded cookie values.',
        zh: '篡改十六进制编码的 Cookie 值。'
    },
    'cookie.url-encoded-tamper': {
        en: 'Tamper with URL-encoded cookie values.',
        zh: '篡改 URL 编码的 Cookie 值。'
    },
    'cookie.json-tamper': {
        en: 'Tamper with JSON-encoded cookie values.',
        zh: '篡改 JSON 编码的 Cookie 值。'
    },
    'cookie.jwt-in-cookie': {
        en: 'JWT stored in a cookie, subject to JWT attacks.',
        zh: '存储在 Cookie 中的 JWT，受 JWT 攻击影响。'
    },
    'cookie.null-byte': {
        en: 'Injects null bytes to truncate cookie values.',
        zh: '注入空字节截断 Cookie 值。'
    },
    'cookie.truncation': {
        en: 'Truncates cookie values to weaken integrity checks.',
        zh: '截断 Cookie 值，削弱完整性校验。'
    },
    'cookie.quoted-string': {
        en: 'Uses quoted strings to confuse cookie parsing.',
        zh: '使用带引号字符串，混淆 Cookie 解析。'
    },
    'cookie.name-case': {
        en: 'Varies cookie name case to bypass case-sensitive checks.',
        zh: '改变 Cookie 名称大小写，绕过区分大小写的检查。'
    },
    'cookie.signature-strip': {
        en: 'Removes cookie signatures to bypass integrity validation.',
        zh: '移除 Cookie 签名，绕过完整性校验。'
    },
    'cookie.duplicate-name': {
        en: 'Sends duplicate cookie names to confuse parsing.',
        zh: '发送重复的 Cookie 名称，混淆解析。'
    },
    'cookie.prefix-confusion': {
        en: 'Exploits cookie name prefixes (__Secure-, __Host-) for confusion.',
        zh: '利用 Cookie 名称前缀（__Secure-、__Host-）造成混淆。'
    },
    'cookie.httponly-strip': {
        en: 'Strips the HttpOnly attribute to expose cookies to scripts.',
        zh: '移除 HttpOnly 属性，使脚本可读取 Cookie。'
    },
    'cookie.samesite-strip': {
        en: 'Strips the SameSite attribute to allow cross-site sending.',
        zh: '移除 SameSite 属性，允许跨站发送 Cookie。'
    },
    'cookie.domain-override': {
        en: 'Overrides the cookie domain to broaden its scope.',
        zh: '覆盖 Cookie 域，扩大作用范围。'
    },
    'cookie.path-override': {
        en: 'Overrides the cookie path to broaden its scope.',
        zh: '覆盖 Cookie 路径，扩大作用范围。'
    },
    'cookie.php-serialized': {
        en: 'Injects PHP serialized objects into cookies.',
        zh: '向 Cookie 注入 PHP 序列化对象。'
    },
    'cookie.java-serialized': {
        en: 'Injects Java serialized objects into cookies.',
        zh: '向 Cookie 注入 Java 序列化对象。'
    }
}
/** Hover descriptions for AuthModuleSection tests. */
const AUTH_TEST_DESCRIPTIONS: Record<string, { en: string; zh: string }> = {
    'jwt::1.1': {
        en: 'Accepts JWTs signed with the none algorithm (no signature).',
        zh: '接受使用 none 算法（无签名）的 JWT。'
    },
    'jwt::1.4': {
        en: 'Trusts a remote JWKS via the jku header.',
        zh: '通过 jku 头信任远程 JWKS。'
    },
    'jwt::1.5': {
        en: 'Trusts a remote certificate via the x5u header.',
        zh: '通过 x5u 头信任远程证书。'
    },
    'jwt::1.6': {
        en: 'Uses kid to traverse paths or inject keys.',
        zh: '使用 kid 进行路径遍历或密钥注入。'
    },
    'jwt::1.7': {
        en: 'Points kid to a known local file.',
        zh: '将 kid 指向已知的本地文件。'
    },
    'jwt::1.8': {
        en: 'Removes the signature while altering claims.',
        zh: '移除签名并篡改声明。'
    },
    'jwt::1.9': { en: 'Does not validate the audience claim.', zh: '不校验受众声明。' },
    'jwt::1.10': { en: 'Does not validate the issuer claim.', zh: '不校验颁发者声明。' },
    'jwt::1.11': {
        en: 'Ignores expiration and not-before claims.',
        zh: '忽略过期和生效时间声明。'
    },
    'jwt::1.12': { en: 'Accepts tokens with no expiration.', zh: '接受无过期时间的令牌。' },
    'jwt::1.14': {
        en: 'Accepts tokens signed with a weak HS256 secret.',
        zh: '接受使用弱 HS256 密钥签名的令牌。'
    },
    'jwt::1.15': {
        en: 'Accepts tokens passed in query or cookie.',
        zh: '接受在查询参数或 Cookie 中传递的令牌。'
    },
    'jwt::1.16': {
        en: 'Confuses JWT type via the typ header.',
        zh: '通过 typ 头混淆 JWT 类型。'
    },
    'jwt::1.17': { en: 'Accepts nested JWTs.', zh: '接受嵌套 JWT。' },
    'oauth2_oidc::2.1': {
        en: 'Uses path traversal in redirect_uri.',
        zh: '在 redirect_uri 中使用路径遍历。'
    },
    'oauth2_oidc::2.4': {
        en: 'Uses parameter pollution in redirect_uri.',
        zh: '在 redirect_uri 中使用参数污染。'
    },
    'oauth2_oidc::2.5': {
        en: 'Matches redirect_uri loosely.',
        zh: '宽松匹配 redirect_uri。'
    },
    'oauth2_oidc::2.11': {
        en: 'Omits PKCE on a public client.',
        zh: '公开客户端省略 PKCE。'
    },
    'oauth2_oidc::2.12': { en: 'Uses a weak PKCE method.', zh: '使用弱 PKCE 方法。' },
    'oauth2_oidc::2.14': {
        en: 'Omits state, enabling login CSRF.',
        zh: '省略 state，导致登录 CSRF。'
    },
    'oauth2_oidc::2.15': {
        en: 'Uses predictable or reusable state.',
        zh: '使用可预测或可复用的 state。'
    },
    'oauth2_oidc::2.16': { en: 'Omits the nonce.', zh: '省略 nonce。' },
    'oauth2_oidc::2.18': {
        en: 'Accepts id_token signed with none.',
        zh: '接受使用 none 签名的 id_token。'
    },
    'oauth2_oidc::2.21': { en: 'Enables the implicit flow.', zh: '启用隐式授权流。' },
    'oauth2_oidc::2.22': {
        en: 'Leaks data via response_mode.',
        zh: '通过 response_mode 泄露数据。'
    },
    'oauth2_oidc::2.23': {
        en: 'Accepts clients with no authentication.',
        zh: '接受无身份验证的客户端。'
    },
    'oauth2_oidc::2.24': {
        en: 'Puts client_secret in the URL.',
        zh: '将 client_secret 放入 URL。'
    },
    'oauth2_oidc::2.25': { en: 'Does not rotate refresh tokens.', zh: '不轮换刷新令牌。' },
    'oauth2_oidc::2.26': {
        en: 'Accepts revoked refresh tokens.',
        zh: '接受已撤销的刷新令牌。'
    },
    'oauth2_oidc::2.27': {
        en: 'Does not detect refresh token reuse.',
        zh: '不检测刷新令牌重用。'
    },
    'oauth2_oidc::2.29': {
        en: 'Uses prompt=none without a session.',
        zh: '在没有会话时使用 prompt=none。'
    },
    'oauth2_oidc::2.32': {
        en: 'Trusts untrusted request/request_uri.',
        zh: '信任不可信的 request/request_uri。'
    },
    'saml::3.1': { en: 'Accepts unsigned SAML assertions.', zh: '接受未签名的 SAML 断言。' },
    'saml::3.2': { en: 'XML Signature Wrapping variant 1.', zh: 'XML 签名包装变体 1。' },
    'saml::3.3': { en: 'XML Signature Wrapping variant 2.', zh: 'XML 签名包装变体 2。' },
    'saml::3.4': { en: 'XML Signature Wrapping variants 3-8.', zh: 'XML 签名包装变体 3-8。' },
    'saml::3.5': {
        en: 'Injects comments during canonicalization.',
        zh: '在标准化期间注入注释。'
    },
    'saml::3.6': { en: 'Confuses XML namespaces.', zh: '混淆 XML 命名空间。' },
    'saml::3.7': {
        en: 'Signs Response instead of Assertion.',
        zh: '对 Response 而非 Assertion 签名。'
    },
    'saml::3.8': { en: 'Ignores time conditions.', zh: '忽略时间条件。' },
    'saml::3.9': { en: 'Replays a SAMLResponse.', zh: '重放 SAMLResponse。' },
    'saml::3.10': {
        en: 'Does not validate Recipient/Destination.',
        zh: '不校验 Recipient/Destination。'
    },
    'saml::3.11': { en: 'Does not validate InResponseTo.', zh: '不校验 InResponseTo。' },
    'saml::3.12': { en: 'Does not validate Audience.', zh: '不校验 Audience。' },
    'saml::3.13': { en: 'Does not allowlist the Issuer.', zh: '不将 Issuer 加入白名单。' },
    'saml::3.14': { en: 'XML External Entity injection.', zh: 'XML 外部实体注入。' },
    'saml::3.15': {
        en: 'Billion laughs XML entity expansion.',
        zh: 'XML 实体膨胀（billion laughs）。'
    },
    'saml::3.18': { en: 'Uses a weak signature algorithm.', zh: '使用弱签名算法。' },
    'saml::3.19': {
        en: 'Trusts attacker-controlled KeyInfo.',
        zh: '信任攻击者控制的 KeyInfo。'
    },
    'saml::3.20': { en: 'Confuses IdP and SP roles.', zh: '混淆 IdP 和 SP 角色。' },
    'wsfed::4.1': { en: 'Tampers with wresult.', zh: '篡改 wresult。' },
    'wsfed::4.2': { en: 'Does not bind wctx.', zh: '不绑定 wctx。' },
    'wsfed::4.3': {
        en: 'Uses wreply for open redirect.',
        zh: '使用 wreply 造成开放重定向。'
    },
    'wsfed::4.4': {
        en: 'Uses wreply traversal or subdomain.',
        zh: '使用 wreply 路径遍历或子域。'
    },
    'wsfed::4.5': {
        en: 'Uses unsigned or wrapped assertion in wresult.',
        zh: 'wresult 中使用未签名或包装的断言。'
    },
    'wsfed::4.6': { en: 'Uses insecure deserialization.', zh: '使用不安全的反序列化。' },
    'wsfed::4.7': { en: 'Leaks wctx in a cookie.', zh: '在 Cookie 中泄露 wctx。' },
    'wsfed::4.8': { en: 'Logout vulnerable to CSRF.', zh: '登出易受 CSRF 攻击。' },
    'cas::5.1': { en: 'Replays a service ticket.', zh: '重放服务票据。' },
    'cas::5.2': { en: 'Issues a long-lived ticket.', zh: '签发长效票据。' },
    'cas::5.3': { en: 'Login vulnerable to CSRF.', zh: '登录易受 CSRF 攻击。' },
    'cas::5.4': { en: 'Uses service path traversal.', zh: '使用服务路径遍历。' },
    'cas::5.5': { en: 'Changes the service origin.', zh: '更改服务来源。' },
    'cas::5.8': { en: 'Ignores the renew parameter.', zh: '忽略 renew 参数。' },
    'cas::5.9': { en: 'Gateway leaks authentication.', zh: '网关泄露身份验证。' },
    'cas::5.10': { en: 'Validates tickets without TLS.', zh: '在未启用 TLS 时校验票据。' },
    'chain::6.1': {
        en: 'Does not validate audience across services.',
        zh: '不跨服务校验受众。'
    },
    'chain::6.5': { en: 'Accepts cross-tenant tokens.', zh: '接受跨租户令牌。' },
    'chain::6.7': { en: 'Confuses subject across protocols.', zh: '跨协议混淆主体。' },
    'chain::6.8': { en: 'Does not propagate logout.', zh: '不传播登出。' },
    'common::7.1': {
        en: 'Compares signatures in non-constant time.',
        zh: '以非恒定时间比较签名。'
    },
    'common::7.7': { en: 'Caches token responses.', zh: '缓存令牌响应。' }
}

function SecurityModuleSection({
    module,
    title,
    masterKey,
    enabledKey,
    tests,
    labels,
    values,
    save,
    pending,
    zh
}: {
    module: string
    title: string
    masterKey: string
    enabledKey: string
    tests: string[]
    labels: Record<string, { en: string; zh: string }>
    values: Record<string, unknown>
    save: (key: string, value: unknown) => void
    pending: boolean
    zh: boolean
}) {
    const enabled = new Set((values[enabledKey] as string[] | undefined) ?? tests)
    const masterOn = Boolean(values[masterKey])
    const enabledCount = tests.filter((t) => enabled.has(t)).length
    const toggleMaster = (on: boolean) => save(masterKey, on)
    const toggleTest = (id: string, checked: boolean) => {
        const next = new Set(enabled)
        if (checked) next.add(id)
        else next.delete(id)
        save(enabledKey, [...next])
    }
    const labelOf = (id: string) => labels[id]?.[zh ? 'zh' : 'en'] ?? id
    return (
        <div className="settings-field">
            <label htmlFor={`security-module-${module}`}>
                {zh ? '模块' : 'Module'} — {module} ({title})
            </label>
            <p className="settings-description muted">
                {zh
                    ? `${enabledCount}/${tests.length} 项已启用`
                    : `${enabledCount}/${tests.length} enabled`}
            </p>
            <p className="settings-description muted">
                {MODULE_DESCRIPTIONS[module]?.[zh ? 'zh' : 'en'] ?? ''}
            </p>
            <input
                id={`security-module-${module}`}
                type="checkbox"
                aria-label={zh ? `启用 ${module}` : `Enable ${module}`}
                checked={masterOn}
                disabled={pending}
                onChange={(e) => toggleMaster(e.target.checked)}
            />
            <div className="settings-examples">
                <div className="settings-example-list">
                    {tests.map((id) => (
                        <div className="settings-example-item" key={id}>
                            <input
                                type="checkbox"
                                checked={enabled.has(id)}
                                disabled={pending}
                                aria-label={labelOf(id)}
                                title={SUBMODULE_DESCRIPTIONS[id]?.[zh ? 'zh' : 'en']}
                                onChange={(e) => toggleTest(id, e.target.checked)}
                            />
                            <span className="settings-example">{labelOf(id)}</span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
