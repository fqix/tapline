import { t } from '../lib/i18n'
import type { HiddenHeadersConfig } from '../../shared/hiddenHeaders'

export type { HiddenHeadersConfig } from '../../shared/hiddenHeaders'
export { applyHiddenHeaders, hiddenNameCount, isHiddenHeaderName } from '../../shared/hiddenHeaders'

/** Global hidden-headers state as mirrored from the extension host. */
export const hiddenHeadersOff: HiddenHeadersConfig = { enabled: false, list: '' }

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
