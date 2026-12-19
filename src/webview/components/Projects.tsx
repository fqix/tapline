import { useCallback, useState } from 'react'
import { formatTime } from '../../shared/model'
import type { ProjectMeta } from '../types/messages'
import { t } from '../lib/i18n'
import { saveState, state, uiRequest, vscode } from '../lib/vscode'

interface ProjectsProps {
    projects: ProjectMeta[]
    activeProjectId: string | undefined
    dirtyProject: boolean
    createProject(name: string): void
    saveProject(): void
    loadProject(id: string): void
    deleteProject(id: string): void
}

export function Projects({
    projects,
    activeProjectId,
    dirtyProject,
    createProject,
    saveProject,
    loadProject,
    deleteProject
}: ProjectsProps) {
    const [collapsed, setCollapsed] = useState(() => {
        const saved = state().collapsed ?? []
        return saved.includes('projects')
    })
    const toggle = useCallback(() => {
        const next = !collapsed
        setCollapsed(next)
        const saved = state().collapsed ?? []
        const updated = next ? [...saved, 'projects'] : saved.filter((id) => id !== 'projects')
        saveState({ collapsed: updated })
    }, [collapsed])
    const create = useCallback(async () => {
        const name = await uiRequest('prompt', t('projectNewName'), '')
        if (typeof name !== 'string' || !name.trim()) return
        createProject(name.trim())
    }, [createProject])
    const isActive = (id: string) => id === activeProjectId
    return (
        <section className="projects">
            <button
                type="button"
                className={`projects-head ${collapsed ? 'collapsed' : ''}`}
                onClick={toggle}
                aria-expanded={!collapsed}
                aria-label={t('projectToggle')}
            >
                <span className="codicon codicon-chevron-${collapsed ? 'down' : 'up'}"></span>
                {t('projectTitle')}
                {activeProjectId !== undefined && (
                    <span className="projects-active">
                        {t('projectActive')}
                        {dirtyProject ? ` · ${t('projectDirty')}` : ''}
                    </span>
                )}
            </button>
            {collapsed ? null : (
                <div className="projects-body">
                    <div className="projects-toolbar">
                        <button type="button" className="button" onClick={create}>
                            {t('projectNew')}
                        </button>
                        {activeProjectId !== undefined && (
                            <button
                                type="button"
                                className="button secondary"
                                onClick={saveProject}
                                disabled={!dirtyProject}
                            >
                                {t('projectSave')}
                            </button>
                        )}
                    </div>
                    {projects.length === 0 ? (
                        <p className="muted projects-empty">{t('projectNone')}</p>
                    ) : (
                        <ul className="projects-list">
                            {projects.map((project) => {
                                const active = isActive(project.id)
                                return (
                                    <li key={project.id} className="projects-item">
                                        <div className="projects-info">
                                            <span className="projects-name" title={project.name}>
                                                {project.name}
                                            </span>
                                            <span className="projects-id mono">{project.id}</span>
                                            {active && (
                                                <span className="projects-badge">
                                                    {t('projectActive')}
                                                    {dirtyProject ? ` · ${t('projectDirty')}` : ''}
                                                </span>
                                            )}
                                        </div>
                                        <div className="projects-actions">
                                            <button
                                                type="button"
                                                className="button secondary"
                                                onClick={() => loadProject(project.id)}
                                                disabled={active}
                                            >
                                                {active ? t('projectActive') : t('projectLoad')}
                                            </button>
                                            <button
                                                type="button"
                                                className="button secondary projects-delete"
                                                onClick={() => deleteProject(project.id)}
                                            >
                                                {t('projectDelete')}
                                            </button>
                                        </div>
                                        <time className="muted projects-updated">
                                            {formatTime(project.updatedAt)}
                                        </time>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </div>
            )}
        </section>
    )
}
