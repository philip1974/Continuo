// 打开「最近打开」里已不存在的目录时的询问框(VSCode:「路径 X 不存在。要从最近打开列表中删除它吗?」[删除] [取消])。
// EmptyWorkspace / 欢迎页的最近列表、ExplorerHeader 的「打开最近」菜单与「打开最近」picker 共用。
import { useCallback, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/lib/ConfirmDialog';
import { useT } from '@/i18n';
import { forgetRecentRoot } from '@/lib/persist/explorer-persist';

export function useRecentRootMissingPrompt(
  /** 确认删除时调用;缺省 forgetRecentRoot(调用方需在删除后安排焦点时传入)。 */
  remove: (path: string) => void = forgetRecentRoot,
): { readonly onMissing: (path: string) => void; readonly dialog: ReactNode } {
  // 排队逐个询问(VSCode 对话框按窗口排队):询问期间另一项也探测到不存在 → 排在后面,不替换正在询问的这项
  //(此前单个状态槽被后到的覆盖:框里换成另一项,前一项的询问丢失,正要按「删除」的用户删掉的是后到的那项)
  const [queue, setQueue] = useState<readonly string[]>([]);
  const missing = queue[0] ?? null;
  const onMissing = useCallback(
    (path: string) => setQueue((q) => (q.includes(path) ? q : [...q, path])),
    [],
  );
  const t = useT();
  const dialog = (
    <ConfirmDialog
      // 每一项是新弹出的询问框(焦点回到默认按钮、读屏播报新标题;VSCode 排队的对话框各自弹出)
      key={missing ?? ''}
      open={missing !== null}
      title={t('panels.explorer.recent_missing.title', { path: missing ?? '' })}
      description={t('panels.explorer.recent_missing.detail')}
      confirmLabel={t('panels.explorer.recent_missing.remove')}
      onCancel={() => setQueue((q) => q.slice(1))}
      onConfirm={() => {
        const p = missing;
        setQueue((q) => q.slice(1));
        if (p !== null) remove(p);
      }}
    />
  );
  return { onMissing, dialog };
}
