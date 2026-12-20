import * as fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import * as path from 'node:path'
import { randomBytes } from 'node:crypto'
import * as vscode from 'vscode'
import type { AgentClient } from './client'
import { preferences } from './preferences'
import type { ProjectData, ProjectMeta } from '../shared/model'
import type { Session } from '../shared/model'

const PROJECTS_DIR = 'projects'
export const META_FILE = 'project.json'
const DATA_FILE = 'data.json'
const ACTIVE_KEY = 'activeProjectId'
const MAX_NAME = 80

/** `<globalStorageUri>/projects`. Documented per-OS below (see README/CHANGELOG). */
export function projectsRoot(context: vscode.ExtensionContext): string {
    return path.join(context.globalStorageUri.fsPath, PROJECTS_DIR)
}

export function projectDir(root: string, id: string): string {
    return path.join(root, id)
}

export function slugify(name: string): string {
    return (
        name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'project'
    )
}

/** `slug` + 8 hex chars from 4 random bytes, e.g. `my-project-a1b2c3d4`. */
export function makeProjectId(name: string): string {
    return `${slugify(name)}-${randomBytes(4).toString('hex')}`
}

export function isValidProjectId(id: string): boolean {
    return id.length > 0 && id.length <= 64 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(id)
}

export async function readMeta(root: string, id: string): Promise<ProjectMeta | undefined> {
    try {
        const raw = await fs.readFile(path.join(projectDir(root, id), META_FILE), 'utf8')
        return JSON.parse(raw) as ProjectMeta
    } catch {
        return undefined
    }
}

/** Unique hosts recorded in a saved project, for project-scoped stats. */
export async function projectHosts(
    context: vscode.ExtensionContext,
    id: string
): Promise<string[]> {
    const root = projectsRoot(context)
    try {
        const raw = await fs.readFile(path.join(projectDir(root, id), DATA_FILE), 'utf8')
        const data = JSON.parse(raw) as { requests?: Array<{ host?: string }> }
        const hosts = new Set<string>()
        for (const r of data.requests ?? []) if (r.host) hosts.add(r.host)
        return [...hosts]
    } catch {
        return []
    }
}

export async function listProjects(context: vscode.ExtensionContext): Promise<{
    projects: ProjectMeta[]
    activeId: string | undefined
}> {
    const root = projectsRoot(context)
    let entries: Dirent[]
    try {
        entries = await fs.readdir(root, { withFileTypes: true })
    } catch {
        return { projects: [], activeId: undefined }
    }
    const metas: ProjectMeta[] = []
    for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const meta = await readMeta(root, entry.name)
        if (meta) metas.push(meta)
    }
    metas.sort((a, b) => b.updatedAt - a.updatedAt)
    return { projects: metas, activeId: context.globalState.get(ACTIVE_KEY) ?? undefined }
}

export async function createProject(
    context: vscode.ExtensionContext,
    name: string,
    client: AgentClient
): Promise<ProjectMeta> {
    const root = projectsRoot(context)
    await fs.mkdir(root, { recursive: true })
    const id = makeProjectId(name)
    const dir = projectDir(root, id)
    await fs.mkdir(dir, { recursive: true })
    const now = Date.now()
    const meta: ProjectMeta = {
        id,
        name: name.trim() || id,
        createdAt: now,
        updatedAt: now
    }
    await fs.writeFile(path.join(dir, META_FILE), JSON.stringify(meta, null, 2))
    // Snapshot the window's current targets, sessions and captured requests so that loading
    // the project restores them instead of overwriting them with empty data.
    const targets = preferences.get<string[]>('targets', [])
    const sessions = preferences.get<Session[]>('sessions', [])
    const transactions = [...client.transactions.values()]
    const hosts = [...new Set(transactions.map((t) => t.host))].sort()
    const data: ProjectData = { targets, hosts, sessions, requests: transactions }
    await fs.writeFile(path.join(dir, DATA_FILE), JSON.stringify(data, null, 2))
    return meta
}

export async function saveProject(
    context: vscode.ExtensionContext,
    client: AgentClient,
    id: string
): Promise<{ meta: ProjectMeta; data: ProjectData }> {
    const root = projectsRoot(context)
    const dir = projectDir(root, id)
    await fs.mkdir(dir, { recursive: true })
    const targets = preferences.get<string[]>('targets', [])
    const sessions = preferences.get<Session[]>('sessions', [])
    const transactions = [...client.transactions.values()]
    const hosts = [...new Set(transactions.map((t) => t.host))].sort()
    const now = Date.now()
    const existing = await readMeta(root, id)
    const meta: ProjectMeta = existing
        ? { ...existing, updatedAt: now }
        : { id, name: id, createdAt: now, updatedAt: now }
    const data: ProjectData = { targets, hosts, sessions, requests: transactions }
    await fs.writeFile(path.join(dir, META_FILE), JSON.stringify(meta, null, 2))
    await fs.writeFile(path.join(dir, DATA_FILE), JSON.stringify(data, null, 2))
    return { meta, data }
}

export async function loadProject(
    context: vscode.ExtensionContext,
    client: AgentClient,
    id: string
): Promise<{ meta: ProjectMeta; data: ProjectData }> {
    const root = projectsRoot(context)
    const dir = projectDir(root, id)
    const raw = await fs.readFile(path.join(dir, DATA_FILE), 'utf8')
    const data = JSON.parse(raw) as ProjectData
    const targets = Array.isArray(data.targets) ? data.targets : []
    const sessions = Array.isArray(data.sessions) ? data.sessions : []
    const requests = Array.isArray(data.requests) ? data.requests : []
    await preferences.update('targets', targets)
    await preferences.update('sessions', sessions)
    client.transactions.clear()
    for (const t of requests) client.transactions.set(t.id, t)
    // Push the loaded requests into the agent's engine so they survive the next reset
    // or reconnect, which resyncs the window's mirror from the agent's snapshot.
    await client.importTransactions(requests)
    const meta = (await readMeta(root, id)) ?? {
        id,
        name: id,
        createdAt: Date.now(),
        updatedAt: Date.now()
    }
    meta.updatedAt = Date.now()
    await fs.writeFile(path.join(dir, META_FILE), JSON.stringify(meta, null, 2))
    await context.globalState.update(ACTIVE_KEY, id)
    return { meta, data: { targets, hosts: [], sessions, requests } }
}

export async function deleteProject(context: vscode.ExtensionContext, id: string): Promise<void> {
    const root = projectsRoot(context)
    await fs.rm(projectDir(root, id), { recursive: true, force: true })
    const active = context.globalState.get(ACTIVE_KEY)
    if (active === id) await context.globalState.update(ACTIVE_KEY, undefined)
}

export function getActiveProjectId(context: vscode.ExtensionContext): string | undefined {
    return context.globalState.get(ACTIVE_KEY) ?? undefined
}

export async function setActiveProjectId(
    context: vscode.ExtensionContext,
    id: string | undefined
): Promise<void> {
    if (id === undefined) await context.globalState.update(ACTIVE_KEY, undefined)
    else await context.globalState.update(ACTIVE_KEY, id)
}
