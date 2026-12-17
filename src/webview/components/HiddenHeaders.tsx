import {
    countHidden,
    hideHeaders,
    isHeaderHidden,
    parseHiddenHeaders
} from '../../shared/hiddenHeaders'
import type { Headers } from '../../shared/model'
import { t } from '../lib/i18n'

/** Global hidden-headers state as mirrored from the extension host. */
export interface HiddenHeadersConfig {
    enabled: boolean
    list: string
}

export const hiddenHeadersOff: HiddenHeadersConfig = { enabled: false, list: '' }

const patternsFor = (config: HiddenHeadersConfig | undefined) =>
    config?.enabled ? parseHiddenHeaders(config.list) : []

/** Filter headers for display only; the original transaction is never changed. */
export function applyHiddenHeaders(
    headers: Headers,
    config: HiddenHeadersConfig | undefined
): { headers: Headers; hidden: number; total: number } {
    const patterns = patternsFor(config)
    const total = Object.keys(headers).length
    if (!patterns.length) return { headers, hidden: 0, total }
    return {
        headers: hideHeaders(headers, true, patterns),
        hidden: countHidden(headers, patterns),
        total
    }
}

export function hiddenNameCount(names: string[], config: HiddenHeadersConfig | undefined): number {
    const patterns = patternsFor(config)
    if (!patterns.length) return 0
    return names.filter((name) => isHeaderHidden(name, patterns)).length
}

export function isHiddenHeaderName(name: string, config: HiddenHeadersConfig | undefined): boolean {
    const patterns = patternsFor(config)
    return patterns.length > 0 && isHeaderHidden(name, patterns)
}

/** Visible warning when noisy headers are filtered out, with a way to turn it off. */
export function HiddenHeadersNotice({ hidden, onDisable }: { hidden: number; onDisable?(): void }) {
    if (hidden <= 0) return null
    return (
        <div className="hidden-headers-notice" role="status">
            <span className="codicon codicon-eye-closed" aria-hidden="true" />
            <span>{t('hiddenHeadersNotice', hidden)}</span>
            {onDisable && (
                <button type="button" className="button secondary" onClick={onDisable}>
                    {t('hiddenHeadersShowAll')}
                </button>
            )}
        </div>
    )
}
