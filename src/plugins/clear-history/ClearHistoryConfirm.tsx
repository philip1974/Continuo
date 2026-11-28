// 清除历史记录的确认框(VSCode dialogService.confirm:warning、正文「此操作不可逆!」、主按钮「清除」)。App 顶层常驻(PickerModals),
// 经 PickerPortal 画在触发命令的窗口。BDD: src/__tests__/clear-recent-history/

import { ConfirmDialog } from '@/lib/ConfirmDialog';
import { useT } from '@/i18n';
import type { TranslationKey } from '../../../electron/shared/i18n-locales/en';
import { confirmClearHistory, useClearHistoryConfirmStore, type ClearHistoryKind } from './clear-history';

const MESSAGE: Record<ClearHistoryKind, TranslationKey> = {
  recentlyOpened: 'clear_history.confirm_recently_opened',
  editorHistory: 'clear_history.confirm_editor_history',
  commandHistory: 'clear_history.confirm_command_history',
};

export function ClearHistoryConfirm() {
  const t = useT();
  const isOpen = useClearHistoryConfirmStore((s) => s.isOpen);
  const kind = useClearHistoryConfirmStore((s) => s.kind);
  const close = useClearHistoryConfirmStore((s) => s.close);
  return (
    <ConfirmDialog
      open={isOpen}
      destructive
      title={t(MESSAGE[kind])}
      description={t('clear_history.irreversible')}
      confirmLabel={t('clear_history.clear')}
      onCancel={close}
      onConfirm={confirmClearHistory}
    />
  );
}
