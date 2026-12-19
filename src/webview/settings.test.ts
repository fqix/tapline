// Regression: `SettingItem` used to destructure a `key` prop that React reserved
// (stripping it), so `key.startsWith(...)` crashed and the Settings panel rendered empty.
import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import React from 'react'

const posted: any[] = []
;(globalThis as any).acquireVsCodeApi = () => ({
    postMessage: (m: any) => posted.push(m),
    getState: () => undefined,
    setState: () => {}
})
Object.defineProperty(globalThis, 'document', {
    value: { documentElement: { lang: 'en' }, body: { dataset: { view: 'settings' } } }
})

describe('Settings view renders', () => {
    it('renders settings for the default category instead of crashing', async () => {
        const { Settings } = await import('./components/Settings')
        const html = renderToString(React.createElement(Settings, { onClose() {}, onRules() {} }))
        expect(html.length).toBeGreaterThan(0)
        // The default category is `general`; autoStart and terminal.profiles live there.
        expect(html).toContain('setting-autoStart')
        expect(html).toContain('setting-terminal.profiles')
        expect(html).not.toContain('Loading settings')
        // No setting may be keyed by the reserved React key (which was undefined).
        expect(html).not.toContain('setting-undefined')
    })
})
