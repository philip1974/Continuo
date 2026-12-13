// 从「最近打开」删除一项并把焦点留在列表(侧栏空态与欢迎页的最近列表共用):原位置的下一项,没有则上一项;列表删空 → fallback
//(「打开文件夹」)。被删按钮随之卸载,不处理焦点会掉到 body / 页面根。
import { useEffect, useRef, type RefObject } from 'react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { forgetRecentRoot } from '@/lib/persist/explorer-persist';

export function useRemoveRecentRoot(
  containerRef: RefObject<HTMLElement | null>,
  /** 显示的列表(位置按它算;欢迎页不列当前文件夹)。 */
  shown: readonly string[],
  itemSelector: string,
  fallbackSelector: string,
): (path: string) => void {
  const recentRoots = useWorkspaceStore((s) => s.recentRoots);
  const refocusIndexRef = useRef<number | null>(null);
  useEffect(() => {
    const index = refocusIndexRef.current;
    const el = containerRef.current;
    if (index === null || el === null) return;
    refocusIndexRef.current = null;
    const items = el.querySelectorAll<HTMLElement>(itemSelector);
    const target = items[Math.min(index, items.length - 1)] ?? el.querySelector<HTMLElement>(fallbackSelector);
    target?.focus();
  }, [recentRoots, containerRef, itemSelector, fallbackSelector]);
  return (path) => {
    refocusIndexRef.current = Math.max(0, shown.indexOf(path));
    forgetRecentRoot(path);
  };
}
