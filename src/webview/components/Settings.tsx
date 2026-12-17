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
import { authTests, type AuthTest } from '../lib/authTests'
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
import { vscode } from '../lib/vscode'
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

const AUTH_MODULE_LABELS: Record<string, string> = {
    'auth::jwt': 'JWT',
    'auth::oauth2_oidc': 'OAuth 2.0 / OIDC',
    'auth::saml': 'SAML 2.0',
    'auth::wsfed': 'WS-Federation',
    'auth::cas': 'CAS',
    'auth::chain': 'SSO chain',
    'auth::common': 'Cross-cutting'
}
/** Auth tests grouped by module, in catalog order. */
const authModules: [string, AuthTest[]][] = Object.entries(
    authTests.reduce<Record<string, AuthTest[]>>((acc, t) => {
        ;(acc[t.module] ??= []).push(t)
        return acc
    }, {})
)
const submoduleOf = (id: string) => id.split('.').slice(1).join('.')
const authTestsByModule = new Map(authModules)
const MODULE_OF_CATEGORY: Record<string, string> = {
    jwt: 'auth::jwt',
    oauth2_oidc: 'auth::oauth2_oidc',
    saml: 'auth::saml',
    wsfed: 'auth::wsfed',
    cas: 'auth::cas',
    chain: 'auth::chain',
    common: 'auth::common'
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

export function Settings({ onClose, onRules }: { onClose(): void; onRules(): void }) {
    const zh = document.documentElement.lang.toLowerCase().startsWith('zh')
    const [values, setValues] = useState<Record<string, unknown>>()
    const [target, setTarget] = useState<CaptureTarget>()
    const [proxy, setProxy] = useState<Extract<HostMessage, { type: 'settings' }>['vscodeProxy']>()
    const [mcp, setMcp] = useState<Extract<HostMessage, { type: 'settings' }>['mcp']>()
    const [oob, setOob] = useState<Extract<HostMessage, { type: 'settings' }>['oob']>()
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const [status, setStatus] = useState('')
    const [pending, setPending] = useState(false)
    const [query, setQuery] = useState('')
    const [category, setCategory] = useState<SettingsCategory>('all')
    const [selectedExamples, setSelectedExamples] = useState<Record<string, string>>({})
    const locale = zh ? 'zh' : 'en'
    const matches = Object.entries(preferenceSchema).filter(
        ([key]) =>
            key !== 'rules' &&
            !isNoisePatternsPreferenceKey(key) &&
            !isAuthTestsPreferenceKey(key) &&
            matchesSetting(key, query)
    )
    const enabledAuthTests = new Set(
        values && Array.isArray(values[authTestsEnabledPreferenceKey])
            ? (values[authTestsEnabledPreferenceKey] as string[])
            : AUTH_TEST_IDS
    )
    const visible = matches.filter(([key]) => {
        // Security Tests are handled by specialized components when category === 'all'.
        // When viewing a specific category (fuzzing, waf, bypass403), they show here.
        if (category === 'all' && key.startsWith('securityTests.')) return false
        return settingsCatalog[key]?.category === category
    })
    // Security Tests list is filtered to the modules detected for the selected request.
    // Security Tests list shows every module regardless of the detected auth mechanism.
    const visibleAuthModules = authModules
    const categories = [
        { id: 'all' as const, en: 'All settings', zh: '全部设置' },
        ...settingsCategories
    ]
    const clearSearch = () => {
        setQuery('')
        setCategory('all')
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
                            setCategory('all')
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
                                {item.id === 'all'
                                    ? matches.length
                                    : [
                                            'jwt',
                                            'oauth2_oidc',
                                            'saml',
                                            'wsfed',
                                            'cas',
                                            'chain',
                                            'common'
                                        ].includes(item.id)
                                      ? authTestsByModule.get(MODULE_OF_CATEGORY[item.id])!.length
                                      : ['fuzzing', 'waf', 'bypass403'].includes(item.id)
                                        ? Object.values(settingsCatalog).filter(
                                              (v) => v.category === item.id
                                          ).length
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
                                  ? Object.values(settingsCatalog).filter(
                                        (v) => v.category === category
                                    ).length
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

                    {category === 'fuzzing' && (
                        <FuzzingSettings
                            values={values ?? {}}
                            drafts={drafts}
                            setDrafts={setDrafts}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {category === 'waf' && (
                        <WafSettings
                            values={values ?? {}}
                            drafts={drafts}
                            setDrafts={setDrafts}
                            save={save}
                            pending={pending}
                            zh={zh}
                        />
                    )}
                    {category === 'bypass403' && (
                        <Bypass403Settings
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
                    {!values ? (
                        <p className="muted">{zh ? '正在加载设置…' : 'Loading settings…'}</p>
                    ) : category === 'all' ? (
                        <>
                            <SettingsCategoryGroup
                                categoryId="general"
                                title={zh ? '常规' : 'General'}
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
                            <SettingsCategoryGroup
                                categoryId="capture"
                                title={zh ? 'HTTP/HTTPS' : 'HTTP/HTTPS'}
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
                            <SettingsCategoryGroup
                                categoryId="grpc"
                                title={'gRPC'}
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
                            <SettingsCategoryGroup
                                categoryId="oob"
                                title={zh ? 'OOB' : 'OOB'}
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
                            <SettingsCategoryGroup
                                categoryId="mcp"
                                title={'MCP'}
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
                            <SettingsCategoryGroup
                                categoryId="environment"
                                title={zh ? '终端与调试' : 'Terminal & Debug'}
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
                            <div className="settings-divider" />
                            <FuzzingSettings
                                values={values}
                                drafts={drafts}
                                setDrafts={setDrafts}
                                save={save}
                                pending={pending}
                                zh={zh}
                            />
                            <div className="settings-category-group">
                                <h4 className="settings-category-title">
                                    {zh ? '字典列表' : 'Wordlists'}
                                </h4>
                            </div>
                            <WafSettings
                                values={values}
                                drafts={drafts}
                                setDrafts={setDrafts}
                                save={save}
                                pending={pending}
                                zh={zh}
                            />
                            <Bypass403Settings
                                values={values}
                                drafts={drafts}
                                setDrafts={setDrafts}
                                save={save}
                                pending={pending}
                                zh={zh}
                            />
                            {authModules.map(([module, tests]) => (
                                <AuthModuleSection
                                    key={module}
                                    module={module}
                                    tests={tests}
                                    enabledAuthTests={enabledAuthTests}
                                    values={values}
                                    drafts={drafts}
                                    setDrafts={setDrafts}
                                    save={save}
                                    pending={pending}
                                    zh={zh}
                                />
                            ))}
                            <div className="settings-divider" />
                        </>
                    ) : (
                        visible.map(([key, schema]) => {
                            const value = values[key]
                            const description =
                                preferenceDescriptions[key]?.[zh ? 'zh' : 'en'] ?? ''
                            const noiseGroup = key.startsWith('filter.')
                                ? NOISE_GROUPS.find((group) => key === `filter.${group.id}`)
                                : undefined
                            const patternsKey = noiseGroup
                                ? noisePatternsPreferenceKey(noiseGroup.id)
                                : undefined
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
                            const selectedExample = noiseGroup
                                ? selectedExamples[noiseGroup.id]
                                : undefined
                            const text =
                                drafts[key] ??
                                (schema.type === 'array'
                                    ? ((value as string[]) ?? []).join('\n')
                                    : schema.type === 'object'
                                      ? JSON.stringify(value, null, 2)
                                      : String(value))
                            return (
                                <div className="settings-field" key={key}>
                                    <label htmlFor={`setting-${key}`}>
                                        {settingsCatalog[key]?.[locale] ?? key}
                                    </label>
                                    <p
                                        className="settings-description muted"
                                        id={`description-${key}`}
                                    >
                                        {description}
                                    </p>
                                    {noiseGroup ? (
                                        <input
                                            id={`setting-${key}`}
                                            aria-describedby={`description-${key}`}
                                            type="checkbox"
                                            checked={
                                                enabledPatterns.size === noiseGroup.tokens.length
                                            }
                                            ref={(element) => {
                                                if (element)
                                                    element.indeterminate =
                                                        enabledPatterns.size > 0 &&
                                                        enabledPatterns.size <
                                                            noiseGroup.tokens.length
                                            }}
                                            disabled={pending}
                                            onChange={(e) =>
                                                save(
                                                    patternsKey!,
                                                    e.target.checked ? [...noiseGroup.tokens] : []
                                                )
                                            }
                                        />
                                    ) : schema.type === 'boolean' ? (
                                        <input
                                            id={`setting-${key}`}
                                            aria-describedby={`description-${key}`}
                                            type="checkbox"
                                            checked={Boolean(value)}
                                            disabled={pending}
                                            onChange={(e) => save(key, e.target.checked)}
                                        />
                                    ) : (
                                        <>
                                            {schema.enum ? (
                                                <select
                                                    id={`setting-${key}`}
                                                    aria-describedby={`description-${key}`}
                                                    value={String(value)}
                                                    disabled={pending}
                                                    onChange={(e) => save(key, e.target.value)}
                                                >
                                                    {schema.enum.map((option) => (
                                                        <option key={option} value={option}>
                                                            {key === 'mcp.analysisTrigger'
                                                                ? option === 'auto'
                                                                    ? zh
                                                                        ? '自动'
                                                                        : 'Auto'
                                                                    : zh
                                                                      ? '手动'
                                                                      : 'Manual'
                                                                : key === 'mcp.analysisMode'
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
                                                                  : key === 'mcp.analysisScope'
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
                                                    id={`setting-${key}`}
                                                    aria-describedby={`description-${key}`}
                                                    type="number"
                                                    min={schema.minimum}
                                                    max={schema.maximum}
                                                    value={text}
                                                    onChange={(e) =>
                                                        setDrafts({
                                                            ...drafts,
                                                            [key]: e.target.value
                                                        })
                                                    }
                                                />
                                            ) : schema.type === 'string' ? (
                                                <>
                                                    <input
                                                        id={`setting-${key}`}
                                                        aria-describedby={`description-${key}`}
                                                        type="text"
                                                        placeholder={
                                                            key === 'hiddenHeaders.list'
                                                                ? 'User-Agent, Sec-Fetch-*, Sec-Ch-Ua-*'
                                                                : undefined
                                                        }
                                                        value={text}
                                                        disabled={pending}
                                                        onChange={(e) =>
                                                            setDrafts({
                                                                ...drafts,
                                                                [key]: e.target.value
                                                            })
                                                        }
                                                    />
                                                    {key === 'hiddenHeaders.list' && (
                                                        <small className="muted">
                                                            {zh
                                                                ? '使用 Prefix-* 按前缀匹配；否则精确匹配（不区分大小写）。留空则不隐藏任何请求头。'
                                                                : 'Use Prefix-* for prefix matching; otherwise exact (case-insensitive). Empty hides nothing.'}
                                                        </small>
                                                    )}
                                                </>
                                            ) : (
                                                <textarea
                                                    id={`setting-${key}`}
                                                    aria-describedby={`description-${key}`}
                                                    rows={schema.type === 'object' ? 12 : 3}
                                                    value={text}
                                                    onChange={(e) =>
                                                        setDrafts({
                                                            ...drafts,
                                                            [key]: e.target.value
                                                        })
                                                    }
                                                />
                                            )}
                                            {schema.type === 'array' && (
                                                <small className="muted">
                                                    {zh ? '每行一项' : 'One item per line'}
                                                    {schema.items?.enum
                                                        ? `: ${schema.items.enum.join(', ')}`
                                                        : ''}
                                                </small>
                                            )}
                                            {target && key === 'terminal.profiles' && (
                                                <EnvironmentPreview
                                                    value={value}
                                                    target={target}
                                                    zh={zh}
                                                />
                                            )}
                                            <button
                                                type="button"
                                                className="button"
                                                disabled={pending || drafts[key] === undefined}
                                                onClick={() => {
                                                    try {
                                                        const parsed =
                                                            schema.type === 'integer'
                                                                ? text.trim()
                                                                    ? Number(text)
                                                                    : NaN
                                                                : schema.type === 'string'
                                                                  ? text.trim()
                                                                  : schema.type === 'array'
                                                                    ? text
                                                                          .split('\n')
                                                                          .map((s) => s.trim())
                                                                          .filter(Boolean)
                                                                    : JSON.parse(text)
                                                        save(key, parsed)
                                                    } catch {
                                                        setStatus(
                                                            zh
                                                                ? '请输入有效 JSON'
                                                                : 'Enter valid JSON'
                                                        )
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
                                                {zh
                                                    ? '匹配的域名和扩展名示例'
                                                    : 'Matching host and extension examples'}
                                            </small>
                                            <div className="settings-example-list">
                                                {noiseGroup.tokens.map((token) => (
                                                    <div
                                                        className="settings-example-item"
                                                        key={token}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={enabledPatterns.has(token)}
                                                            disabled={pending}
                                                            aria-label={
                                                                zh
                                                                    ? `启用 ${token}`
                                                                    : `Enable ${token}`
                                                            }
                                                            onChange={(e) => {
                                                                const next = new Set(
                                                                    enabledPatterns
                                                                )
                                                                if (e.target.checked)
                                                                    next.add(token)
                                                                else next.delete(token)
                                                                save(patternsKey!, [...next])
                                                            }}
                                                        />
                                                        <button
                                                            type="button"
                                                            className="settings-example"
                                                            aria-expanded={
                                                                selectedExample === token
                                                            }
                                                            aria-controls={`filter-example-${noiseGroup.id}`}
                                                            onClick={() =>
                                                                setSelectedExamples((previous) => ({
                                                                    ...previous,
                                                                    [noiseGroup.id]:
                                                                        previous[noiseGroup.id] ===
                                                                        token
                                                                            ? ''
                                                                            : token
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
                                    {key === 'port' && (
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
                                                {proxy?.effective ||
                                                    (zh ? '默认 / 系统' : 'Default / system')}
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
                                                    (zh
                                                        ? ' · 与当前抓包端口不同'
                                                        : ' · Differs from current capture port')}
                                            </p>
                                            <div
                                                className="settings-proxy-buttons"
                                                aria-busy={pending}
                                            >
                                                <button
                                                    type="button"
                                                    className="button"
                                                    disabled={pending || !proxy?.canSet}
                                                    onClick={() => {
                                                        setPending(true)
                                                        setStatus(
                                                            zh ? '正在设置代理…' : 'Setting proxy…'
                                                        )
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
                                                        setStatus(
                                                            zh ? '正在移除代理…' : 'Removing proxy…'
                                                        )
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
                        })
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
    const label = AUTH_MODULE_LABELS[module] ?? module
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
                                aria-label={
                                    zh
                                        ? `启用 ${submoduleOf(t.id)} ${t.title}`
                                        : `Enable ${submoduleOf(t.id)} ${t.title}`
                                }
                                onChange={(e) => {
                                    const next = new Set(enabledAuthTests)
                                    if (e.target.checked) next.add(t.id)
                                    else next.delete(t.id)
                                    save(authTestsEnabledPreferenceKey, [...next])
                                }}
                            />
                            <span className="settings-example">
                                {submoduleOf(t.id)} · {t.title}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}

function SettingItem({
    key,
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
    key: string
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
    const value = values[key]
    const description = preferenceDescriptions[key]?.[locale] ?? ''
    const noiseGroup = key.startsWith('filter.')
        ? NOISE_GROUPS.find((group) => key === `filter.${group.id}`)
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
        drafts[key] ??
        (schema.type === 'array'
            ? ((value as string[]) ?? []).join('\n')
            : schema.type === 'object'
              ? JSON.stringify(value, null, 2)
              : String(value))
    return (
        <div className="settings-field" key={key}>
            <label htmlFor={`setting-${key}`}>{settingsCatalog[key]?.[locale] ?? key}</label>
            <p className="settings-description muted" id={`description-${key}`}>
                {description}
            </p>
            {noiseGroup ? (
                <input
                    id={`setting-${key}`}
                    aria-describedby={`description-${key}`}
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
                    id={`setting-${key}`}
                    aria-describedby={`description-${key}`}
                    type="checkbox"
                    checked={Boolean(value)}
                    disabled={pending}
                    onChange={(e) => save(key, e.target.checked)}
                />
            ) : (
                <>
                    {schema.enum ? (
                        <select
                            id={`setting-${key}`}
                            aria-describedby={`description-${key}`}
                            value={String(value)}
                            disabled={pending}
                            onChange={(e) => save(key, e.target.value)}
                        >
                            {schema.enum.map((option) => (
                                <option key={option} value={option}>
                                    {key === 'mcp.analysisTrigger'
                                        ? option === 'auto'
                                            ? zh
                                                ? '自动'
                                                : 'Auto'
                                            : zh
                                              ? '手动'
                                              : 'Manual'
                                        : key === 'mcp.analysisMode'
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
                                          : key === 'mcp.analysisScope'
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
                            id={`setting-${key}`}
                            aria-describedby={`description-${key}`}
                            type="number"
                            min={schema.minimum}
                            max={schema.maximum}
                            value={text}
                            onChange={(e) =>
                                setDrafts({
                                    ...drafts,
                                    [key]: e.target.value
                                })
                            }
                        />
                    ) : schema.type === 'string' ? (
                        <>
                            <input
                                id={`setting-${key}`}
                                aria-describedby={`description-${key}`}
                                type="text"
                                placeholder={
                                    key === 'hiddenHeaders.list'
                                        ? 'User-Agent, Sec-Fetch-*, Sec-Ch-Ua-*'
                                        : undefined
                                }
                                value={text}
                                disabled={pending}
                                onChange={(e) =>
                                    setDrafts({
                                        ...drafts,
                                        [key]: e.target.value
                                    })
                                }
                            />
                            {key === 'hiddenHeaders.list' && (
                                <small className="muted">
                                    {zh
                                        ? '使用 Prefix-* 按前缀匹配；否则精确匹配（不区分大小写）。留空则不隐藏任何请求头。'
                                        : 'Use Prefix-* for prefix matching; otherwise exact (case-insensitive). Empty hides nothing.'}
                                </small>
                            )}
                        </>
                    ) : (
                        <textarea
                            id={`setting-${key}`}
                            aria-describedby={`description-${key}`}
                            rows={schema.type === 'object' ? 12 : 3}
                            value={text}
                            onChange={(e) =>
                                setDrafts({
                                    ...drafts,
                                    [key]: e.target.value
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
                    {target && key === 'terminal.profiles' && (
                        <EnvironmentPreview value={value} target={target} zh={zh} />
                    )}
                    <button
                        type="button"
                        className="button"
                        disabled={pending || drafts[key] === undefined}
                        onClick={() => {
                            try {
                                const parsed =
                                    schema.type === 'integer'
                                        ? text.trim()
                                            ? Number(text)
                                            : NaN
                                        : schema.type === 'string'
                                          ? text.trim()
                                          : schema.type === 'array'
                                            ? text
                                                  .split('\n')
                                                  .map((s) => s.trim())
                                                  .filter(Boolean)
                                            : JSON.parse(text)
                                save(key, parsed)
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
            {key === 'port' && (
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
    title: string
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
    const groupVisible = visible.filter(([k]) => settingsCatalog[k]?.category === categoryId)
    if (!groupVisible.length) return null
    return (
        <div className="settings-category-group">
            <h4 className="settings-category-title">{title}</h4>
            {groupVisible.map(([key, schema]) => (
                <SettingItem
                    key={key}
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
            ))}
        </div>
    )
}

function sampleRequest(token: string): string {
    if (token.startsWith('.')) return `https://example.com/assets/sample${token}`
    const host = token.startsWith('*.') ? `api.${token.slice(2)}` : token
    return `https://${host}/resource`
}

/**
 * Shared state and helpers for the fuzzing / WAF / 401-403 settings sections.
 */
function useFuzzFieldUI({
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
    const [errors, setErrors] = useState<Record<string, string>>({})
    const locale = zh ? 'zh' : 'en'
    const clearError = (key: string) =>
        setErrors((old) => {
            const next = { ...old }
            delete next[key]
            return next
        })
    const labelOf = (key: string) => settingsCatalog[key]?.[locale] ?? key
    const hintOf = (key: string) => preferenceDescriptions[key]?.[locale] ?? ''
    const shown = (key: string) => drafts[key] ?? String(values[key] ?? '')
    const note = zh
        ? 'Solo aplica a peticiones generadas automáticamente (fuzzer y futuros escáneres); no al proxy manual ni al repetidor.'
        : 'Applies to fuzzer and automated tests only; not to the manual proxy or Repeater.'
    const parse = (raw: string): number | null => {
        const n = Number(raw.trim())
        return Number.isFinite(n) ? n : null
    }
    const problem = (
        key: string,
        min: number | undefined,
        max: number | undefined,
        value: number | null
    ) => {
        if (value === null) return null
        if (!Number.isFinite(value)) return zh ? 'Ingrese un número' : 'Enter a number'
        if (min !== undefined && value < min) return zh ? `Mínimo ${min}` : `Minimum ${min}`
        if (max !== undefined && value > max) return zh ? `Máximo ${max}` : `Maximum ${max}`
        return null
    }
    const commit = (key: string, min: number | undefined, max: number | undefined) => {
        clearError(key)
        const raw = drafts[key]
        if (raw === undefined) return
        const value = raw.trim() === '' ? null : parse(raw)
        const bad = problem(key, min, max, value)
        if (bad) {
            setErrors((old) => ({ ...old, [key]: bad }))
            return
        }
        save(key, value)
    }
    return { errors, setErrors, clearError, labelOf, hintOf, shown, note, commit }
}

function FuzzingSettings({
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
    const { errors, clearError, labelOf, hintOf, shown, note, commit } = useFuzzFieldUI({
        values,
        drafts,
        setDrafts,
        save,
        pending,
        zh
    })
    return (
        <Section id="fuzzing" title={zh ? '模糊测试' : 'Fuzzing'}>
            <p className="settings-description muted">{note}</p>
            <div className="settings-field">
                {[
                    { key: 'securityTests.delayMs', min: 0, max: 60000, placeholder: '0' },
                    { key: 'securityTests.jitterMs', min: 0, max: 10000, placeholder: '0' },
                    { key: 'securityTests.maxConcurrent', min: 1, max: 50, placeholder: '1' },
                    { key: 'securityTests.pathDepth', min: 1, max: 5, placeholder: '1' },
                    { key: 'securityTests.timeoutMs', min: 1000, max: 120000, placeholder: '30000' }
                ].map((field) => (
                    <div key={field.key} className="settings-row">
                        <label htmlFor={`setting-${field.key}`} title={hintOf(field.key)}>
                            {labelOf(field.key)}
                        </label>
                        <input
                            id={`setting-${field.key}`}
                            type="text"
                            min={field.min}
                            max={field.max}
                            placeholder={field.placeholder}
                            value={shown(field.key)}
                            disabled={pending}
                            onChange={(e) => {
                                clearError(field.key)
                                setDrafts({ ...drafts, [field.key]: e.target.value })
                            }}
                            onBlur={() => commit(field.key, field.min, field.max)}
                        />
                        {errors[field.key] && (
                            <span className="settings-error">{errors[field.key]}</span>
                        )}
                    </div>
                ))}
                {[
                    { key: 'securityTests.rps', min: 1, placeholder: '' },
                    { key: 'securityTests.stopOnFailures', min: 1, placeholder: '10' }
                ].map((field) => (
                    <div key={field.key} className="settings-row">
                        <label htmlFor={`setting-${field.key}`} title={hintOf(field.key)}>
                            {labelOf(field.key)}
                        </label>
                        <input
                            id={`setting-${field.key}`}
                            type="text"
                            min={field.min}
                            placeholder={field.placeholder}
                            value={shown(field.key)}
                            disabled={pending}
                            onChange={(e) => {
                                clearError(field.key)
                                setDrafts({ ...drafts, [field.key]: e.target.value })
                            }}
                            onBlur={() => commit(field.key, field.min, undefined)}
                        />
                        <span className="settings-muted">
                            {zh ? ' (vacío = deshabilitado)' : ' (empty = disabled)'}
                        </span>
                        {errors[field.key] && (
                            <span className="settings-error">{errors[field.key]}</span>
                        )}
                    </div>
                ))}
                <div className="settings-row">
                    <label
                        className="settings-checkbox"
                        title={hintOf('securityTests.respectRobots')}
                    >
                        <input
                            id="setting-securityTests.respectRobots"
                            type="checkbox"
                            checked={Boolean(values['securityTests.respectRobots'])}
                            disabled={pending}
                            onChange={(e) => {
                                clearError('securityTests.respectRobots')
                                save('securityTests.respectRobots', e.target.checked)
                            }}
                        />
                        {labelOf('securityTests.respectRobots')}
                    </label>
                </div>
            </div>
        </Section>
    )
}

function WafSettings({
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
    const { clearError, labelOf, hintOf, shown, commit } = useFuzzFieldUI({
        values,
        drafts,
        setDrafts,
        save,
        pending,
        zh
    })
    return (
        <Section id="waf" title={zh ? 'WAF 测试' : 'WAF'}>
            <div className="settings-field">
                <div className="settings-row">
                    <label htmlFor="setting-securityTests.waf" title={hintOf('securityTests.waf')}>
                        {labelOf('securityTests.waf')}
                    </label>
                    <input
                        id="setting-securityTests.waf"
                        type="checkbox"
                        checked={Boolean(values['securityTests.waf'])}
                        disabled={pending}
                        onChange={(e) => {
                            clearError('securityTests.waf')
                            save('securityTests.waf', e.target.checked)
                        }}
                    />
                </div>
            </div>
        </Section>
    )
}

function Bypass403Settings({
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
    const { clearError, labelOf, hintOf, shown, commit } = useFuzzFieldUI({
        values,
        drafts,
        setDrafts,
        save,
        pending,
        zh
    })
    return (
        <Section id="bypass403" title={zh ? '绕过 401/403' : '401/403 bypass'}>
            <div className="settings-field">
                <div className="settings-row">
                    <label
                        htmlFor="setting-securityTests.bypass403"
                        title={hintOf('securityTests.bypass403')}
                    >
                        {labelOf('securityTests.bypass403')}
                    </label>
                    <input
                        id="setting-securityTests.bypass403"
                        type="checkbox"
                        checked={Boolean(values['securityTests.bypass403'])}
                        disabled={pending}
                        onChange={(e) => {
                            clearError('securityTests.bypass403')
                            save('securityTests.bypass403', e.target.checked)
                        }}
                    />
                </div>
            </div>
        </Section>
    )
}
