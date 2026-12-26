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
    // 选中项没被别处改过(下标与上次记的相同)→ 沿用「选过」;被改了(用户移动 / 输入把它重置回第一项而归一后的查询没变,
    // 如 ⌘P 补 `:行号`、尾随空格)→ 按新下标:停在第一项 = 没选过
    const kept = prev !== null && prev.query === query && prev.index === selectedIndex;
    const chosen = kept ? prev.chosen || prev.index > 0 : selectedIndex > 0;
    let followed = false;
    // 选中项停在第一项(没移动过)不跟:新排到最前的项成为默认选中
    if (kept && prev.list !== list && chosen && prev.key !== undefined) {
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
