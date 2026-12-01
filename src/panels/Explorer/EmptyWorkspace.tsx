import { useEffect, useRef } from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { Button, IconButton, TruncateStart } from '@/design';
import { forgetRecentRoot } from '@/lib/persist/explorer-persist';
import { useRecentRootMissingPrompt } from './RecentRootMissingDialog';
import { openRecentRootOrNotify } from './open-recent-root';
import { useSelectWorkspaceFolder } from './hooks/useSelectWorkspaceFolder';
import { useT } from '@/i18n';
import { SR_ONLY_STYLE } from '@/lib/sr-only';
import { recentRootAccessibleName, recentRootLabelParts } from './path-utils';

// 未选 workspace 时占位:中央"打开文件夹"按钮(VSCode 风)。
// 调 fs.selectDirectory(原生对话框)→ setRoot,store 一变 Explorer 容器自动切到 FolderTree。
export function EmptyWorkspace() {
  const setRoot = useWorkspaceStore((s) => s.setRoot);
  const recentRoots = useWorkspaceStore((s) => s.recentRoots);
  const { busy, selectFolder } = useSelectWorkspaceFolder();
  const t = useT();

  const open = (): void => void selectFolder();

  // 从最近列表删除(VSCode:悬停条目出现 ×;焦点在条目上按 Delete 同效)。删除后焦点留在列表:原位置的下一项,
  // 没有则上一项;列表删空则回到「打开文件夹」(被删按钮卸载,不处理焦点会掉到 body)。
  const rootRef = useRef<HTMLDivElement>(null);
  const refocusIndexRef = useRef<number | null>(null);
  const removeRecent = (path: string): void => {
    refocusIndexRef.current = Math.max(0, recentRoots.indexOf(path));
    forgetRecentRoot(path);
  };
  useEffect(() => {
    const index = refocusIndexRef.current;
    const el = rootRef.current;
    if (index === null || el === null) return;
    refocusIndexRef.current = null;
    const items = el.querySelectorAll<HTMLButtonElement>('[data-recent-open]');
    const target = items[Math.min(index, items.length - 1)] ?? el.querySelector<HTMLButtonElement>('[data-open-folder]');
    target?.focus();
  }, [recentRoots]);
  // 打开时发现目录已不存在 → 询问是否从列表删除(焦点在被点的条目上,删除后同样移到相邻项)。
  const missingPrompt = useRecentRootMissingPrompt(removeRecent);

  return (
    <div
      ref={rootRef}
      // 很矮的窗口:内容放不下时 safe 居中退回顶端、自身纵向滚动(不溢出到标题栏 / 被下方大纲盖住;Tab 到的项随之滚入视图)
      className="flex h-full w-full flex-col items-center justify-center-safe gap-4 overflow-y-auto p-6 text-center text-sm text-fg-muted"
    >
      <div className="text-xs uppercase tracking-wider text-fg-dim">
        {t('panels.explorer.empty.no_folder')}
      </div>
      <Button
        variant="outlined"
        size="md"
        onClick={open}
        disabled={busy}
        data-open-folder
        // 显式 tabindex=0:弹窗关闭时焦点还原的祖先回退(design/focus-return)取侧栏里第一个 [tabindex="0"] 作落点 —— 空态没有
        // 它时(如无工作区、焦点在大纲上用命令面板关掉编辑器,大纲树卸载)会越过空态落到侧栏调宽拖拽条
        tabIndex={0}
        // a11y(A96,A93 同族):打开系统目录选择器进行中标 aria-busy(忙碌语义)。
        aria-busy={busy}
      >
        {busy
          ? t('panels.explorer.empty.opening')
          : t('panels.explorer.empty.open_folder')}
      </Button>
      {/* a11y(A96,A51 同族):opening 瞬时态焦点在按钮/原生对话框切换时反馈不稳 →
          视觉隐藏 role=status 镜像「打开中」(仅 busy 时输出)。 */}
      <span style={SR_ONLY_STYLE} role="status">
        {busy ? t('panels.explorer.empty.opening') : ''}
      </span>
      {recentRoots.length > 0 && (
        <div className="mt-4 w-full max-w-xs text-left">
          <div className="px-3 pb-1 text-2xs uppercase tracking-wider text-fg-dim">
            {t('panels.explorer.empty.recent')}
          </div>
          {/* a11y(A19):最近目录是常驻列表,不是弹出菜单 → 用 ul/li + 普通 button(role=
              button),不用 role=menu/MenuItem(role=menuitem) —— 后者会让 AT 误读成应用菜单,
              且 menuitem 脱离 menu 父级本就是非法 ARIA。行项用 design Button ghost(左对齐
              全宽),保持视觉一致又恢复正确语义。 */}
          <ul aria-label={t('panels.explorer.empty.recent')}>
            {recentRoots.map((p) => {
              const { name, parent } = recentRootLabelParts(p);
              return (
                <li key={p} className="group flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-w-0 flex-1 justify-start"
                    onClick={() => void openRecentRootOrNotify(p, setRoot, missingPrompt.onMissing)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Delete') return;
                      e.preventDefault();
                      removeRecent(p);
                    }}
                    title={p}
                    data-recent-open
                    // a11y(A80,A78 同族):可见 basename/parent 可截断且同名不可区分 → aria-label「名称，父路径」
                    //(含完整路径;以可见文字开头,WCAG 2.5.3)。
                    aria-label={recentRootAccessibleName(p)}
                  >
                    {/* 名称优先(VSCode 最近列表同款):名称不收缩(上限 60%),父路径占剩余宽度并从前截断,
                        保留靠近名称的末尾目录;完整路径在 title。 */}
                    <span className="flex w-full min-w-0 items-baseline gap-2">
                      <span className="max-w-[60%] shrink-0 truncate font-medium">{name}</span>
                      {parent && (
                        <TruncateStart text={parent} title={p} className="min-w-0 flex-1 text-2xs text-fg-dim" />
                      )}
                    </span>
                  </Button>
                  {/* 悬停条目或键盘聚焦到 × 时显示(VSCode 最近项的删除按钮);键盘用户也可在条目上按 Delete。 */}
                  <IconButton
                    size="xs"
                    className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => removeRecent(p)}
                    title={t('panels.explorer.empty.remove_recent')}
                    aria-label={t('panels.explorer.empty.remove_recent_aria', { path: p })}
                  >
                    ✕
                  </IconButton>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {missingPrompt.dialog}
    </div>
  );
}
