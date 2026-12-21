import { expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Transaction } from '../../shared/model'
import {
    createProject,
    deleteProject,
    getActiveProjectId,
    isValidProjectId,
    listProjects,
    loadProject,
    makeProjectId,
    saveProject,
    setActiveProjectId,
    slugify
} from '../../extension/projects'

vi.mock('../../extension/preferences', () => ({
    preferences: {
        get: vi.fn(() => []),
        update: vi.fn(async () => {})
    }
}))

const makeContext = (root: string) => {
    const storage = new Map<string, unknown>()
    return {
        globalStorageUri: { fsPath: root },
        globalState: {
            get: (key: string) => storage.get(key),
            update: async (key: string, value: unknown) => storage.set(key, value)
        }
    } as any
}

const makeClient = () =>
    ({
        transactions: new Map<string, Transaction>(),
        importTransactions: vi.fn(async () => {})
    }) as any

const dir = () => mkdtempSync(join(tmpdir(), 'tapline-projects-'))

it('slugifies a project name', () => {
    expect(slugify('My Project')).toBe('my-project')
    expect(slugify('A/B:C!')).toBe('a-b-c')
    expect(slugify('   ')).toBe('project')
})

it('makes a stable id shape', () => {
    const id = makeProjectId('My Project')
    expect(/^my-project-[0-9a-f]{8}$/.test(id)).toBe(true)
    expect(isValidProjectId(id)).toBe(true)
    expect(isValidProjectId('a')).toBe(true)
    expect(isValidProjectId('-bad')).toBe(false)
    expect(isValidProjectId('bad-')).toBe(false)
    expect(isValidProjectId('UPPER')).toBe(false)
})

it('creates, lists, saves, loads and deletes a project', async () => {
    const root = dir()
    const context = makeContext(root)
    const client = makeClient()

    expect((await listProjects(context)).projects).toEqual([])

    const meta = await createProject(context, 'Mi Proyecto', client)
    expect(meta.name).toBe('Mi Proyecto')
    expect(isValidProjectId(meta.id)).toBe(true)

    const listed = await listProjects(context)
    expect(listed.projects.map((p) => p.id)).toContain(meta.id)
    expect(listed.activeId).toBeUndefined()

    const t = { id: 't1', host: 'example.test' } as Transaction
    client.transactions.set('t1', t)
    const { data } = await saveProject(context, client, meta.id)
    expect(data.targets).toEqual([])
    expect(data.sessions).toEqual([])
    expect(data.requests.map((r) => r.id)).toEqual(['t1'])

    await setActiveProjectId(context, meta.id)
    expect(getActiveProjectId(context)).toBe(meta.id)

    client.transactions.clear()
    await loadProject(context, client, meta.id)
    expect(client.transactions.get('t1')?.id).toBe('t1')
    expect(getActiveProjectId(context)).toBe(meta.id)

    await deleteProject(context, meta.id)
    expect((await listProjects(context)).projects).toEqual([])
    expect(getActiveProjectId(context)).toBeUndefined()

    rmSync(root, { recursive: true, force: true })
})
