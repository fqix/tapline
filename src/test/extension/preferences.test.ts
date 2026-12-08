import { describe, expect, it, vi } from 'vitest'
import type * as vscode from 'vscode'
import { Preferences, validatePreference } from '../../extension/preferences'
import { preferenceSchema } from '../../shared/preferences'
import { NOISE_GROUPS, noisePatternsPreferenceKey } from '../../shared/noise'
/** Legacy `tapline.*` user settings, as VS Code's configuration would report them. */
const legacy = vi.hoisted(() => ({ values: { maxEntries: 4123 } as Record<string, unknown> }))
vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: () => ({
            inspect: (key: string) => ({
                globalValue: legacy.values[key],
                workspaceValue: 4999
            })
        })
    }
}))

/**
 * Extension state that behaves like VS Code's in the one way that matters here. Updates of
 * one tick are flushed together; what was flushed comes back as a change notification that
 * replaces the whole in-memory copy. Here that echo arrives one write late, just before
 * the next flush: later than VS Code usually delivers it, and enough to lose values.
 */
function echoingState() {
    let value: Record<string, unknown> = {}
    let echo: Record<string, unknown> | undefined
    let waiting: (() => void)[] = []
    const flush = () => {
        if (echo) value = echo
        echo = structuredClone(value)
        const replies = waiting
        waiting = []
        for (const reply of replies) reply()
    }
    return {
        writes: 0,
        get: (key: string) => value[key],
        update(key: string, next: unknown) {
            value[key] = next
            return new Promise<void>((resolve) => {
                if (!waiting.length) {
                    this.writes++
                    setTimeout(flush, 0)
                }
                waiting.push(resolve)
            })
        },
        /** Deliver the last echo, as storage eventually does. */
        settle() {
            if (echo) value = echo
        }
    }
}
function setup(data = new Map<string, unknown>()) {
    const subscriptions: { dispose(): void }[] = []
    const context = {
        globalState: {
            get: (key: string) => data.get(key),
            update: async (key: string, value: unknown) => {
                data.set(key, value)
            }
        },
        subscriptions
    } as unknown as vscode.ExtensionContext
    return { data, context, dispose: () => subscriptions.forEach((d) => d.dispose()) }
}
describe('global preferences', () => {
    it('defaults to all hosts while preserving a saved passthrough preference', async () => {
        expect(new Preferences().get('ssl.hosts')).toEqual(['*'])
        const fixture = setup(new Map<string, unknown>([['preferences.ssl.hosts', []]]))
        const store = new Preferences()
        await store.initialize(fixture.context)
        expect(store.get('ssl.hosts')).toEqual([])
        fixture.dispose()
    })
    it('accepts upstream certificates by default but preserves an explicit strict setting', async () => {
        expect(new Preferences().get('ssl.insecureUpstream')).toBe(true)
        const fixture = setup(
            new Map<string, unknown>([['preferences.ssl.insecureUpstream', false]])
        )
        const store = new Preferences()
        await store.initialize(fixture.context)
        expect(store.get('ssl.insecureUpstream')).toBe(false)
        fixture.dispose()
    })
    it('migrates only explicit global values once and preserves subsequent edits', async () => {
        const fixture = setup()
        const store = new Preferences()
        await store.initialize(fixture.context)
        expect(store.get('maxEntries')).toBe(4123)
        const events: string[] = []
        store.onDidChange((event) => {
            if (event.affectsConfiguration('tapline.maxEntries')) events.push('maxEntries')
        })
        await store.update('maxEntries', 4567)
        expect(events).toEqual(['maxEntries'])
        fixture.dispose()
        const next = setup(fixture.data)
        const restored = new Preferences()
        await restored.initialize(next.context)
        expect(restored.get('maxEntries')).toBe(4567)
        next.dispose()
    })
    it('migrates existing noise group toggles to selected patterns', async () => {
        const fixture = setup(
            new Map<string, unknown>([
                ['preferences.filter.cdn', false],
                ['preferences.filter.analytics', true]
            ])
        )
        const store = new Preferences()
        await store.initialize(fixture.context)
        const analytics = NOISE_GROUPS.find((group) => group.id === 'analytics')!
        expect(store.get(noisePatternsPreferenceKey('cdn'))).toEqual([])
        expect(store.get(noisePatternsPreferenceKey('analytics'))).toEqual(analytics.tokens)
        fixture.dispose()
    })
    it('migrates every legacy setting in one write, so a late echo cannot drop any', async () => {
        // The hazard itself: values written one await at a time do not survive.
        const sequential = echoingState()
        await sequential.update('a', 1)
        await sequential.update('b', 2)
        await sequential.update('c', 3)
        sequential.settle()
        expect([sequential.get('a'), sequential.get('b'), sequential.get('c')]).toEqual([
            1,
            undefined,
            undefined
        ])

        const state = echoingState()
        const subscriptions: { dispose(): void }[] = []
        legacy.values = { autoStart: false, 'ssl.hosts': [], 'mcp.port': 3627, 'filter.cdn': false }
        try {
            const store = new Preferences()
            await store.initialize({
                globalState: state,
                subscriptions
            } as unknown as vscode.ExtensionContext)
            state.settle()
            expect(state.writes).toBe(1)
            expect(store.migrated).toEqual(['autoStart', 'ssl.hosts', 'mcp.port', 'filter.cdn'])
            expect(store.unsaved).toEqual([])
            expect(store.get('ssl.hosts')).toEqual([])
            expect(store.get('mcp.port')).toBe(3627)
            // The noise patterns follow the toggle that was migrated in the same batch.
            expect(store.get(noisePatternsPreferenceKey('cdn'))).toEqual([])
            expect(state.get('preferences.migrated')).toBe(true)
            expect(state.get('preferences.noisePatternsMigrated')).toBe(true)
        } finally {
            legacy.values = { maxEntries: 4123 }
            subscriptions.forEach((d) => d.dispose())
        }
    })
    it('reports values that storage does not keep', async () => {
        const data = new Map<string, unknown>()
        const subscriptions: { dispose(): void }[] = []
        const store = new Preferences()
        await store.initialize({
            globalState: {
                get: (key: string) => data.get(key),
                // Loses one key every time, whatever is written.
                update: async (key: string, value: unknown) => {
                    if (key !== 'preferences.maxEntries') data.set(key, value)
                }
            },
            subscriptions
        } as unknown as vscode.ExtensionContext)
        expect(store.unsaved).toEqual(['maxEntries'])
        expect(store.get('maxEntries')).toBe(preferenceSchema.maxEntries.default)
        subscriptions.forEach((d) => d.dispose())
    })
    it('rejects invalid values without changing storage', async () => {
        const fixture = setup()
        const store = new Preferences()
        await store.initialize(fixture.context)
        await expect(store.update('maxEntries', 0)).rejects.toThrow()
        await expect(store.update('unknown', true)).rejects.toThrow()
        await expect(store.update('terminal.profiles', ['invalid'])).rejects.toThrow()
        expect(store.get('maxEntries')).toBe(4123)
        fixture.dispose()
    })
    it('detects shared storage updates and notifies subscribers', async () => {
        vi.useFakeTimers()
        const fixture = setup()
        const store = new Preferences()
        await store.initialize(fixture.context)
        const listener = vi.fn()
        store.onDidChange(listener)
        fixture.data.set('preferences.ssl.hosts', ['example.com'])
        vi.advanceTimersByTime(2000)
        expect(store.get('ssl.hosts')).toEqual(['example.com'])
        expect(listener.mock.calls[0][0].affectsConfiguration('tapline.ssl')).toBe(true)
        fixture.dispose()
        vi.useRealTimers()
    })
    it('accepts every default and returns detached values', async () => {
        for (const schema of Object.values(preferenceSchema))
            expect(validatePreference(schema.default, schema)).toBe(true)
        const store = new Preferences()
        store.get<string[]>('ssl.hosts').push('example.com')
        expect(store.get('ssl.hosts')).toEqual(['*'])
    })
})
