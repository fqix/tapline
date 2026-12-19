// Regression: `SettingItem` used to destructure a `key` prop that React reserved
// (stripping it), so `key.startsWith(...)` crashed and the Settings panel rendered empty.
import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import React from 'react'
import { settingsCategories, type SettingsCategory } from './lib/settingsCatalog'

const posted: any[] = []
;(globalThis as any).acquireVsCodeApi = () => ({
    postMessage: (m: any) => posted.push(m),
    getState: () => undefined,
    setState: () => {}
})
Object.defineProperty(globalThis, 'document', {
    value: { documentElement: { lang: 'en' }, body: { dataset: { view: 'settings' } } }
})

const ids = (html: string) => [...html.matchAll(/id="([^"]*)"/g)].map((m) => m[1])

async function renderSettings(category?: SettingsCategory) {
    const { Settings } = await import('./components/Settings')
    return renderToString(
        React.createElement(Settings, {
            onClose() {},
            onRules() {},
            ...(category ? { initialCategory: category } : {})
        })
    )
}

describe('Settings view renders', () => {
    it('renders settings for the default category instead of crashing', async () => {
        const html = await renderSettings()
        expect(html.length).toBeGreaterThan(0)
        // The default category is `general`; autoStart and terminal.profiles live there.
        expect(html).toContain('setting-autoStart')
        expect(html).toContain('setting-terminal.profiles')
        expect(html).not.toContain('Loading settings')
        // No setting may be keyed by the reserved React key (which was undefined).
        expect(html).not.toContain('setting-undefined')
    })

    it.each(settingsCategories.map((category) => category.id))(
        'renders %s without duplicate element ids',
        async (category) => {
            const html = await renderSettings(category)
            const seen = new Set<string>()
            for (const id of ids(html)) {
                expect(seen.has(id), `duplicate id "${id}" in ${category}`).toBe(false)
                seen.add(id)
            }
        }
    )
})

describe('security module settings render once', () => {
    it.each([
        { category: 'waf', module: 'security::waf', subs: 6 },
        { category: 'bypass403', module: 'security::bypass403', subs: 8 }
    ] as const)(
        'renders %s module section with master toggle and each submodule once',
        async ({ category, module, subs }) => {
            const html = await renderSettings(category)
            const masterId = `security-module-${module}`
            expect(html).toContain(`id="${masterId}"`)
            expect(ids(html).filter((id) => id === masterId)).toHaveLength(1)
            // One example item per submodule, none duplicated by the generic group.
            expect((html.match(/class="settings-example-item"/g) ?? []).length).toBe(subs)
            // Nav button count equals number of submodules, not catalog rows (1).
            expect(html).toContain(`>${subs}</span>`)
            // The legacy master toggle and the redundant enabledTests list are both
            // rendered inside the custom SecurityModuleSection, not generically.
            const setting = `setting-securityTests.${module.split('::')[1]}`
            expect(ids(html)).not.toContain(setting)
            expect(ids(html)).not.toContain(`${setting}.enabledTests`)
            expect(html).not.toContain(`id="description-${setting}.enabledTests"`)
        }
    )
})

describe('fuzzing settings render once', () => {
    it('renders all seven fuzzing settings without a duplicate section heading', async () => {
        const html = await renderSettings('fuzzing')
        const keys = [
            'securityTests.delayMs',
            'securityTests.jitterMs',
            'securityTests.maxConcurrent',
            'securityTests.pathDepth',
            'securityTests.timeoutMs',
            'securityTests.rps',
            'securityTests.stopOnFailures'
        ]
        for (const key of keys) {
            expect(ids(html).filter((id) => id === `setting-${key}`)).toHaveLength(1)
            expect(ids(html).filter((id) => id === `description-${key}`)).toHaveLength(1)
        }
        for (const label of [
            'Delay between requests (ms)',
            'Jitter (ms)',
            'Max concurrent requests',
            'Path wordlist depth',
            'Default timeout per request (ms)',
            'RPS limit',
            'Stop on N consecutive failures'
        ]) {
            expect(html).toContain(label)
        }
        expect((html.match(/>Save</g) ?? []).length).toBe(7)
        expect(html).not.toContain('settings-category-title')
    })
})
