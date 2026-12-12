import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { OOBInteraction, OobState } from '../webview/types/messages'
import { preferences } from './preferences'

/** JSON line emitted by `interactsh-client -json`. */
interface InteractshJsonEvent {
    id?: string
    protocol?: string
    'unique-id'?: string
    'full-id'?: string
    'raw-request'?: string
    raw?: string
    timestamp?: string
    'remote-address'?: string
    'q-type'?: string
}

/** Callbacks kept for display; older ones are dropped first. */
const MAX_INTERACTIONS = 500
const STARTUP_TIMEOUT_MS = 20000
const ANSI_ESCAPE = /\x1b\[[0-9;]*m/g

export type OobSpawn = (
    command: string,
    args: string[],
    options: { stdio: ['ignore', 'pipe', 'pipe']; windowsHide: boolean }
) => ChildProcess

/** Locate `interactsh-client` in PATH or standard Go / pdtm bin directories. */
export function findInteractshClient(
    platform: NodeJS.Platform = process.platform,
    env: NodeJS.ProcessEnv = process.env,
    home: string = homedir(),
    exists: (path: string) => boolean = existsSync
): string {
    const binary = platform === 'win32' ? 'interactsh-client.exe' : 'interactsh-client'
    const dirs = [
        ...(env.PATH ?? '').split(delimiter).filter(Boolean),
        join(home, '.pdtm', 'go', 'bin'),
        join(home, 'go', 'bin'),
        ...(platform === 'win32'
            ? []
            : ['/usr/local/go/bin', '/usr/local/bin', '/opt/homebrew/bin'])
    ]
    for (const dir of dirs) {
        const candidate = join(dir, binary)
        if (exists(candidate)) return candidate
    }
    return binary
}

/** Extract the generated OOB hostname from an `interactsh-client` output line. */
export function parseInteractshUrl(line: string, afterListingBanner = false): string | undefined {
    const clean = line.replace(ANSI_ESCAPE, '').trim()
    if (!clean || clean.startsWith('{')) return undefined
    const body = clean.replace(/^\[[A-Z]+\]\s*/i, '').trim()
    const candidate = body
        .split(/\s+/)[0]
        ?.replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .toLowerCase()
    if (!candidate) return undefined
    if (
        candidate === 'projectdiscovery.io' ||
        candidate.endsWith('.projectdiscovery.io') ||
        candidate === 'github.com' ||
        candidate.endsWith('.github.com') ||
        candidate === 'interactsh.com'
    )
        return undefined
    if (/^[a-z0-9]{16,}\.[a-z0-9.-]+\.[a-z]{2,}$/.test(candidate)) return candidate
    if (afterListingBanner && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(candidate)) return candidate
    return undefined
}

/**
 * One `interactsh-client` process for this window, started/killed from Settings or on
 * startup, whose generated URL replaces `{{OUT-OF-BAND}}` in fuzz payloads.
 */
export class Oob {
    interactions: OOBInteraction[] = []
    private endpoint?: { url: string; correlationId: string }
    private process?: ChildProcess
    private starting?: Promise<void>
    private listeners = new Set<() => void>()

    constructor(
        private readonly spawnClient: OobSpawn = spawn,
        private readonly resolveBinary: () => string = findInteractshClient
    ) {}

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
        return (this.starting ??= this.launch().finally(() => (this.starting = undefined)))
    }

    private launch(): Promise<void> {
        if (this.endpoint) return Promise.resolve()
        if (!preferences.get<boolean>('oob.enabled', false))
            return Promise.reject(new Error('Enable OOB in Settings first'))

        const binary = this.resolveBinary()
        const args = ['-json']
        const server = preferences.get<string>('oob.server', '').trim()
        if (server) args.push('-server', server)

        return new Promise<void>((resolve, reject) => {
            let settled = false
            let sawListingBanner = false
            const recentErrors: string[] = []
            const child = this.spawnClient(binary, args, {
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true
            })
            this.process = child

            const fail = (error: Error) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                if (this.process === child) this.process = undefined
                this.endpoint = undefined
                try {
                    child.kill()
                } catch {
                    // Ignore kill errors after failure.
                }
                this.changed()
                reject(error)
            }

            const timer = setTimeout(
                () => fail(new Error('Timed out waiting for interactsh-client OOB URL')),
                STARTUP_TIMEOUT_MS
            )
            timer.unref?.()

            const onLine = (rawLine: string) => {
                if (this.process !== child) return
                const clean = rawLine.replace(ANSI_ESCAPE, '').trim()
                if (!clean) return

                if (clean.startsWith('{')) {
                    try {
                        const event = JSON.parse(clean) as InteractshJsonEvent
                        if (
                            event.protocol ||
                            event['raw-request'] ||
                            event['unique-id'] ||
                            event['full-id']
                        ) {
                            this.recordInteraction(event)
                            return
                        }
                    } catch {
                        // Fall through to non-JSON parsing.
                    }
                }

                if (/Listing\s+\d+\s+payload/i.test(clean)) {
                    sawListingBanner = true
                    return
                }

                if (!this.endpoint) {
                    const url = parseInteractshUrl(clean, sawListingBanner)
                    if (url) {
                        this.endpoint = { url, correlationId: url.split('.')[0] }
                        if (!settled) {
                            settled = true
                            clearTimeout(timer)
                            this.changed()
                            resolve()
                        }
                        return
                    }
                }

                if (/^\[(?:ERR|FTL)\]/i.test(clean) || /error|failed/i.test(clean)) {
                    recentErrors.push(clean)
                    if (recentErrors.length > 5) recentErrors.shift()
                }
            }

            if (child.stdout) createInterface({ input: child.stdout }).on('line', onLine)
            if (child.stderr) createInterface({ input: child.stderr }).on('line', onLine)

            child.on('error', (error: NodeJS.ErrnoException) => {
                const message =
                    error.code === 'ENOENT'
                        ? 'interactsh-client not found in PATH. Install interactsh-client to use OOB.'
                        : error.message
                fail(new Error(message))
            })

            child.on('exit', (code, signal) => {
                if (!settled) {
                    const detail = recentErrors.join(' | ')
                    fail(
                        new Error(
                            detail ||
                                `interactsh-client exited before returning an OOB URL (${signal ?? code ?? 'unknown'})`
                        )
                    )
                    return
                }
                if (this.process === child) {
                    this.process = undefined
                    this.endpoint = undefined
                    this.changed()
                }
            })
        })
    }

    private recordInteraction(item: InteractshJsonEvent) {
        const interaction: OOBInteraction = {
            id: item.id ?? randomUUID(),
            endpointId: item['full-id'] ?? item['unique-id'] ?? this.endpoint?.correlationId ?? '',
            protocol: item.protocol ?? 'unknown',
            raw: item['raw-request'] ?? item.raw ?? JSON.stringify(item),
            timestamp: item.timestamp ? new Date(item.timestamp).getTime() : Date.now()
        }
        this.interactions.push(interaction)
        if (this.interactions.length > MAX_INTERACTIONS)
            this.interactions.splice(0, this.interactions.length - MAX_INTERACTIONS)
        this.changed()
    }

    stop() {
        const child = this.process
        this.process = undefined
        this.endpoint = undefined
        if (child) {
            try {
                child.kill('SIGTERM')
            } catch {
                // Ignore if already exited.
            }
        }
        this.changed()
    }

    private changed() {
        for (const listener of this.listeners) listener()
    }
}

export const oob = new Oob()
