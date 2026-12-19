// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import React from 'react'
;(globalThis as any).acquireVsCodeApi = () => ({
    postMessage: () => {},
    getState: () => undefined,
    setState: () => {}
})
Object.defineProperty(globalThis, 'document', {
    value: { documentElement: { lang: 'en' }, body: { dataset: { view: 'settings' } } }
})

const count = (html: string, id: string) => (html.match(new RegExp(`id="${id}"`, 'g')) ?? []).length

const WAF_SUBS = 6
const BYPASS403_SUBS = 8

describe('waf/bypass403 settings render once', () => {
    it.each([
        { category: 'waf', module: 'security::waf', subs: WAF_SUBS },
        { category: 'bypass403', module: 'security::bypass403', subs: BYPASS403_SUBS }
    ] as const)(
        'renders %s module section with master toggle and each submodule once',
        async ({ category, module, subs }) => {
            const { Settings } = await import('./components/Settings')
            const html = renderToString(
                React.createElement(Settings, {
                    onClose() {},
                    onRules() {},
                    initialCategory: category
                })
            )
            const masterId = `security-module-${module}`
            expect(html).toContain(`id="${masterId}"`)
            expect(count(html, masterId)).toBe(1)
            // One example item per submodule, none duplicated by the generic group.
            expect((html.match(/class="settings-example-item"/g) ?? []).length).toBe(subs)
            // Nav button count equals number of submodules, not catalog rows (1).
            expect(html).toContain(`>${subs}</span>`)
            // The legacy `setting-securityTests.*` master toggle is rendered
            // inside the custom SecurityModuleSection, not as a generic setting item.
            // Only `*.enabledTests` (the sub-test list) is rendered generically.
            expect(html).not.toContain(`id="setting-securityTests.${module.split('::')[1]}"`)
            expect(html).toContain(
                `id="setting-securityTests.${module.split('::')[1]}.enabledTests"`
            )
        }
    )
})
