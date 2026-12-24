// 选择器开着时列表变了(异步结果到达 / 后台刷新 / 插件注册注销命令 / 最近列表跨窗同步)而查询没变、用户已移动过选中项 →
// 选中项跟着原来那一项(VSCode pickerQuickAccess 慢结果到达时保留活动项,microsoft/vscode#102480)。只按下标记的话,
// 高亮会悄悄移到相邻项,Enter 作用到另一项(打开别的文件 / 执行别的命令 / 切到别的工作区)。
//
// BDD: src/__tests__/picker-shared/

import { useLayoutEffect, useRef } from 'react';

export function useFollowSelectedItem<T>(
  list: readonly T[],
  query: string,
  selectedIndex: number,
  keyOf: (item: T) => string,
  select: (index: number) => void,
): void {
  const ref = useRef<{ list: readonly T[]; query: string; index: number; key: string | undefined } | null>(null);
  useLayoutEffect(() => {
    const prev = ref.current;
    let index = selectedIndex;
    // 选中项停在第一项(没移动过)不跟:新排到最前的项成为默认选中
    if (prev !== null && prev.list !== list && prev.query === query && prev.index === selectedIndex && prev.index > 0 && prev.key !== undefined) {
      const found = list.findIndex((item) => keyOf(item) === prev.key);
      if (found >= 0 && found !== selectedIndex) {
        index = found;
        select(found);
      }
    }
    const at = list[index];
    ref.current = { list, query, index, key: at === undefined ? undefined : keyOf(at) };
  }, [list, query, selectedIndex, keyOf, select]);
}
