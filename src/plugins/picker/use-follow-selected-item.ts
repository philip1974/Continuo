// 选择器开着时列表变了(异步结果到达 / 后台刷新 / 插件注册注销命令 / 最近列表跨窗同步)而查询没变、用户已移动过选中项 →
// 选中项跟着原来那一项(VSCode pickerQuickAccess 慢结果到达时保留活动项,microsoft/vscode#102480)。只按下标记的话,
// 高亮会悄悄移到相邻项,Enter 作用到另一项(打开别的文件 / 执行别的命令 / 切到别的工作区)。
//
// BDD: src/__tests__/picker-shared/

import { useLayoutEffect, useRef } from 'react';

export function useFollowSelectedItem<T>(
  list: readonly T[],
  /** 输入框里的原文(不归一):与上次不同 = 用户输入过,选中项已被重置。 */
  query: string,
  selectedIndex: number,
  keyOf: (item: T) => string,
  select: (index: number) => void,
): void {
  // chosen = 选中项是用户选的 / 跟随过来的(查询没变期间):跟随把它挪到第一项后仍是「选过的」,下次列表变化照样跟
  //(此前只看下标 > 0,挪到第一项后被当成没动过,再次重排时高亮落到别的项)
  const ref = useRef<{
    list: readonly T[];
    query: string;
    index: number;
    key: string | undefined;
    chosen: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const prev = ref.current;
    let index = selectedIndex;
    // query 是输入框里的原文(调用方不归一):任何输入都把选中项重置回第一项 = 没选过(⌘P 补 `:行号`、尾随空格也算);查询没变时
    // 下标变了 = 用户移动(含 ↑ 回到第一项,VSCode 保留活动项)
    const kept = prev !== null && prev.query === query;
    const chosen = kept && (prev.chosen || prev.index > 0 || prev.index !== selectedIndex);
    let followed = false;
    // 选中项停在第一项(没移动过)不跟:新排到最前的项成为默认选中
    if (kept && prev.list !== list && prev.index === selectedIndex && chosen && prev.key !== undefined) {
      const found = list.findIndex((item) => keyOf(item) === prev.key);
      if (found >= 0 && found !== selectedIndex) {
        index = found;
        followed = true;
        select(found);
      }
    }
    const at = list[index];
    ref.current = { list, query, index, key: at === undefined ? undefined : keyOf(at), chosen: followed || chosen };
  }, [list, query, selectedIndex, keyOf, select]);
}
