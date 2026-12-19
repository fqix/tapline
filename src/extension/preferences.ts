import * as vscode from 'vscode'
import { preferenceSchema, type PreferenceSchema } from '../shared/preferences'
import { NOISE_GROUPS, noisePatternsPreferenceKey, noisePreferenceKey } from '../shared/noise'

type Change = { affectsConfiguration(section: string): boolean }

export function validatePreference(value: unknown, schema: PreferenceSchema): boolean {
    if (Array.isArray(schema.type))
        return schema.type.some((type) => validatePreference(value, { ...schema, type }))
    if (schema.type === 'null') return value === null
    if (schema.type === 'number') return typeof value === 'number' && Number.isFinite(value)
    if (schema.type === 'integer')
        return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= (schema.minimum ?? -Infinity) &&
            value <= (schema.maximum ?? Infinity)
        )
    if (schema.type === 'array')
        return (
            Array.isArray(value) &&
            value.every((item) => !schema.items || validatePreference(item, schema.items))
        )
    if (schema.type === 'object') {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false
        const fields = value as Record<string, unknown>
        return (
            (schema.required ?? []).every((key) => key in fields) &&
            Object.entries(fields).every(([key, item]) => {
                const child =
                    schema.properties?.[key] ??
                    (typeof schema.additionalProperties === 'object'
                        ? schema.additionalProperties
                        : undefined)
                return child
                    ? validatePreference(item, child)
                    : schema.additionalProperties !== false
            })
        )
    }
    return typeof value === schema.type && (!schema.enum || schema.enum.includes(value as string))
}

export class Preferences {
    private storage?: vscode.Memento
    private snapshot = ''
    private listeners = new Set<(event: Change) => void>()
    /**
     * Legacy settings copied over by this activation, `undefined` when that had already
     * happened. Logged on start: a setting that was not migrated silently falls back to its
     * default, which is otherwise indistinguishable from a setting that was never made.
     */
    migrated?: string[]
    /** Values migration could not get into storage; empty when all of it held. */
    unsaved: string[] = []
    readonly onDidChange = (listener: (event: Change) => void) => {
        this.listeners.add(listener)
        return {
            dispose: () => {
                this.listeners.delete(listener)
            }
        }
    }
    async initialize(context: vscode.ExtensionContext) {
        const storage = (this.storage = context.globalState)
        // Everything migration has to store is collected first and written as one batch.
        const writes = new Map<string, unknown>()
        const read = (key: string) => (writes.has(key) ? writes.get(key) : storage.get(key))
        if (!storage.get('preferences.migrated')) {
            const legacy = vscode.workspace.getConfiguration('tapline')
            this.migrated = []
            for (const [key, schema] of Object.entries(preferenceSchema)) {
                const value = legacy.inspect(key)?.globalValue
                if (
                    value !== undefined &&
                    storage.get(`preferences.${key}`) === undefined &&
                    validatePreference(value, schema)
                ) {
                    writes.set(`preferences.${key}`, value)
                    this.migrated.push(key)
                }
            }
            writes.set('preferences.migrated', true)
        }
        if (!storage.get('preferences.noisePatternsMigrated')) {
            for (const group of NOISE_GROUPS) {
                const patternsKey = `preferences.${noisePatternsPreferenceKey(group.id)}`
                if (read(patternsKey) !== undefined) continue
                const toggle = noisePreferenceKey(group.id)
                const enabled =
                    read(`preferences.${toggle}`) ?? preferenceSchema[toggle]?.default ?? true
                writes.set(patternsKey, enabled ? [...group.tokens] : [])
            }
            writes.set('preferences.noisePatternsMigrated', true)
        }
        this.unsaved = await this.store(writes)
        this.snapshot = JSON.stringify(this.values())
        const timer = setInterval(() => this.refresh(), 2000)
        timer.unref()
        context.subscriptions.push({
            dispose: () => {
                clearInterval(timer)
                this.listeners.clear()
                this.storage = undefined
            }
        })
    }
    /**
     * Write several values as one, and return the keys that did not hold afterwards.
     *
     * Legacy settings stored one `await` at a time were seen migrated and gone again within
     * the same millisecond. The likely reason, not observed directly: VS Code replaces its
     * in-memory copy of an extension's state whenever storage reports a change to it, the
     * echo of the extension's own writes included, so a late echo of an earlier write undoes
     * a later one, which is then saved back without it. Updates issued in one tick reach
     * storage as a single write, which leaves no older state to fall back to.
     */
    private async store(values: Map<string, unknown>): Promise<string[]> {
        const storage = this.storage!
        let pending = [...values]
        for (let attempt = 0; pending.length && attempt < 3; attempt++) {
            await Promise.all(
                pending.map(([key, value]) => storage.update(key, structuredClone(value)))
            )
            pending = pending.filter(
                ([key, value]) => JSON.stringify(storage.get(key)) !== JSON.stringify(value)
            )
        }
        return pending.map(([key]) => key.replace(/^preferences\./, ''))
    }
    get<T>(key: string, fallback?: T): T {
        const stored = this.storage?.get(`preferences.${key}`)
        // `null` is a stored value (e.g. "unlimited" for RPS / stop-on-failures), not "unset".
        // Only fall back to the default when the key was never stored.
        if (stored !== undefined) return structuredClone(stored) as T
        return structuredClone(preferenceSchema[key]?.default ?? fallback) as T
    }
    values(): Record<string, unknown> {
        return Object.fromEntries(Object.keys(preferenceSchema).map((key) => [key, this.get(key)]))
    }
    async update(key: string, value: unknown) {
        const schema = preferenceSchema[key]
        if (!schema || !validatePreference(value, schema))
            throw new Error(`Invalid setting: ${key}`)
        if (!this.storage) throw new Error('Settings storage is not initialized')
        await this.storage.update(`preferences.${key}`, structuredClone(value))
        this.refresh()
    }
    private refresh() {
        const values = this.values()
        const next = JSON.stringify(values)
        if (next === this.snapshot) return
        const previous = JSON.parse(this.snapshot || '{}') as Record<string, unknown>
        this.snapshot = next
        const changed = Object.keys(values).filter(
            (key) => JSON.stringify(values[key]) !== JSON.stringify(previous[key])
        )
        const event = {
            affectsConfiguration: (section: string) =>
                changed.some(
                    (key) =>
                        `tapline.${key}` === section || `tapline.${key}`.startsWith(section + '.')
                )
        }
        for (const listener of this.listeners) listener(event)
    }
}
export const preferences = new Preferences()
