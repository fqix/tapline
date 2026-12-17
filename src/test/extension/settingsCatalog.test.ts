import { describe, expect, it } from 'vitest'
import {
    matchesSetting,
    settingsCatalog,
    settingsCategories
} from '../../webview/lib/settingsCatalog'
import { preferenceSchema, isAuthTestsPreferenceKey } from '../../shared/preferences'
import { isNoisePatternsPreferenceKey } from '../../shared/noise'

describe('settings navigation and search', () => {
    it('places every editable setting in a valid category', () => {
        expect(Object.keys(settingsCatalog).sort()).toEqual(
            Object.keys(preferenceSchema)
                .filter(
                    (key) =>
                        key !== 'rules' &&
                        !isNoisePatternsPreferenceKey(key) &&
                        !isAuthTestsPreferenceKey(key)
                )
                .sort()
        )
        for (const item of Object.values(settingsCatalog))
            expect(settingsCategories.some((category) => category.id === item.category)).toBe(true)
    })
    it('matches Chinese and English names, descriptions, keys and categories', () => {
        expect(matchesSetting('mcp.port', 'MCP port')).toBe(true)
        expect(matchesSetting('mcp.analysisRequestLimit', 'requests analysis')).toBe(true)
        expect(matchesSetting('mcp.timeoutSeconds', 'timeout seconds')).toBe(true)
        expect(matchesSetting('mcp.analysisMode', 'traffic analysis')).toBe(true)
        expect(matchesSetting('mcp.analysisScope', 'Targets')).toBe(true)
        expect(matchesSetting('mcp.llmApiBaseUrl', 'Llama')).toBe(true)
        expect(preferenceSchema['mcp.analysisScope'].default).toBe('targets')
        expect(preferenceSchema['mcp.analysisRequestLimit'].default).toBe(15)
        expect(preferenceSchema['mcp.timeoutSeconds'].default).toBe(60)
        expect(matchesSetting('port', '3606')).toBe(true)
        expect(matchesSetting('port', '代理端口')).toBe(true)
        expect(matchesSetting('ssl.hosts', '解密')).toBe(true)
        expect(matchesSetting('ssl.noHosts', '不解密')).toBe(true)
        expect(matchesSetting('ssl.noHosts', 'Bypass HTTPS')).toBe(true)
        expect(matchesSetting('ssl.noProxy', 'NO_PROXY')).toBe(true)
        expect(matchesSetting('ssl.noProxy', '绕过代理')).toBe(true)
        expect(matchesSetting('grpc.protoFiles', 'protoFiles')).toBe(true)
        expect(matchesSetting('terminal.profiles', '终端与调试')).toBe(true)
        expect(matchesSetting('ssl.hosts', '  HOST   patterns ')).toBe(true)
        expect(matchesSetting('mcp.port', 'grpc')).toBe(false)
        expect(matchesSetting('maxEntries', 'limit nonexistent')).toBe(false)
        expect(matchesSetting('maxEntries', '   ')).toBe(true)
    })
    it('puts security modules below HTTP/HTTPS and enables every auth test by default', () => {
        const ids = settingsCategories.map((c) => c.id)
        expect(ids.indexOf('capture')).toBeLessThan(ids.indexOf('jwt'))
        expect(ids.indexOf('jwt')).toBeLessThan(ids.indexOf('common'))
        expect(preferenceSchema['authTests.enabled'].default).toHaveLength(107)
        expect(ids).toContain('jwt')
        expect(ids).toContain('oauth2_oidc')
        expect(ids).toContain('saml')
        expect(ids).toContain('wsfed')
        expect(ids).toContain('cas')
        expect(ids).toContain('chain')
        expect(ids).toContain('common')
        expect(ids).not.toContain('security')
        expect(ids).not.toContain('filters')
        expect(ids).not.toContain('headers')
        expect(ids).toContain('wordlists')
    })
})
