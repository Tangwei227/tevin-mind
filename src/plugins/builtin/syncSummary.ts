import { t } from '../../i18n'
import type { SyncResult } from '../../sync/engine'

/** Cloud and Git report the same set of map changes. */
export function syncSummary(result: SyncResult | null) {
  if (!result) return t('Waiting for the first sync.', '正在等待首次同步。')
  const { pulled, pushed, merged } = result
  const changes = [
    pulled && t('Received changes', '已接收更改'),
    pushed && t('sent changes', '已发送更改'),
    merged && t(`merged ${merged} map${merged > 1 ? 's' : ''}`, `已合并 ${merged} 张导图`),
  ].filter(Boolean)
  return changes.join(t(', ', '，')).replace(/^./, (ch) => ch.toUpperCase()) || t('Everything is up to date.', '所有内容均为最新版本。')
}
