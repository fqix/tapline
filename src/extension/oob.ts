import { randomUUID } from 'node:crypto'
import type { OOBInteraction, OobState } from '../webview/types/messages'
import { preferences } from './preferences'

/** The subset of an interactsh poll result this client reads. */
interface InteractionPayload {
    id?: string
    protocol?: string
    raw?: string
    timestamp?: string
    http?: { method: string; path: string; headers?: Record<string, string>; body?: string }
}

const POLL_MS = 5000
/** Callbacks kept for display; older ones are dropped first. */
const MAX_INTERACTIONS = 500

/**
 * One interactsh endpoint for this window, started from Settings and filled in by
 * `{{OUT-OF-BAND}}` in fuzz payloads. A window keeps its own so stopping it never cuts
 * another window's tests.
 */
export class Oob {
    interactions: OOBInteraction[] = []
    private endpoint?: { url: string; correlationId: string; secret: string; server: string }
    private timer?: ReturnType<typeof setInterval>
    private starting?: Promise<void>
    private listeners = new Set<() => void>()

    readonly onDidChange = (listener: () => void) => {
        this.listeners.add(listener)
        return { dispose: () => this.listeners.delete(listener) }
    }

    get state(): OobState {
        return {
            running: Boolean(this.endpoint),
            url: this.endpoint?.url,
            interactions: this.interactions
        }
    }
    /** Hostname to put in place of `{{OUT-OF-BAND}}`, or undefined while stopped. */
    get url() {
        return this.endpoint?.url
    }

    start() {
        return (this.starting ??= this.register().finally(() => (this.starting = undefined)))
    }

    private async register() {
        if (this.endpoint) return
        if (!preferences.get<boolean>('oob.enabled', false))
            throw new Error('Enable OOB in Settings first')
        const server = (preferences.get<string>('oob.server') || 'https://interactsh.com').replace(
            /\/$/,
            ''
        )
        const res = await fetch(`${server}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 'secret-key': '', 'public-key': '' })
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as {
            url?: string
            correlation_id?: string
            'correlation-id'?: string
            id?: string
            secret?: string
        }
        if (!data.url) throw new Error('The OOB server returned no URL')
        this.endpoint = {
            url: data.url,
            correlationId: data['correlation-id'] ?? data.correlation_id ?? data.id ?? '',
            secret: data.secret ?? '',
            server
        }
        this.changed()
        this.timer = setInterval(() => void this.poll(), POLL_MS)
        this.timer.unref()
        void this.poll()
    }

    stop() {
        if (this.timer) clearInterval(this.timer)
        this.timer = undefined
        this.endpoint = undefined
        this.changed()
    }

    private async poll() {
        const endpoint = this.endpoint
        if (!endpoint) return
        try {
            const url = `${endpoint.server}/poll?id=${encodeURIComponent(endpoint.correlationId)}&secret=${encodeURIComponent(endpoint.secret)}`
            const res = await fetch(url)
            if (!res.ok) return
            const data = (await res.json()) as {
                data?: InteractionPayload[]
                interactions?: InteractionPayload[]
            }
            let added = false
            for (const item of data.data ?? data.interactions ?? []) {
                const id = item.id ?? randomUUID()
                if (this.interactions.some((i) => i.id === id)) continue
                this.interactions.push(this.toInteraction(endpoint, id, item))
                added = true
            }
            if (this.interactions.length > MAX_INTERACTIONS)
                this.interactions.splice(0, this.interactions.length - MAX_INTERACTIONS)
            if (added) this.changed()
        } catch {
            // Ignore polling errors; the next tick retries.
        }
    }

    private toInteraction(
        endpoint: NonNullable<Oob['endpoint']>,
        id: string,
        item: InteractionPayload
    ): OOBInteraction {
        return {
            id,
            endpointId: endpoint.correlationId,
            protocol: item.protocol ?? 'unknown',
            raw: item.raw ?? JSON.stringify(item),
            http: item.http
                ? {
                      method: item.http.method,
                      path: item.http.path,
                      headers: item.http.headers ?? {},
                      body: item.http.body ?? ''
                  }
                : undefined,
            timestamp: item.timestamp ? new Date(item.timestamp).getTime() : Date.now()
        }
    }

    private changed() {
        for (const listener of this.listeners) listener()
    }
}

export const oob = new Oob()
