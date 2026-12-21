/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/workbench/contrib/files/browser/views/explorerViewer.ts(FileSorter.compare)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// 资源管理器排序方式(VSCode explorer.sortOrder)。同一目录的子项在 renderer 侧按设置排序(列子项 / 刷新共用;default 也在这里按
// renderer 的 collator 核对),listDir 自身的顺序固定为 default(目录优先 + 名字自然序,见 electron/main/ipc/fs/list-dir.ts)。
// 与 VSCode 的差异:没有文件嵌套(explorer.fileNesting),故不提供 foldersNestsFiles;不提供
// explorer.sortOrderLexicographicOptions / sortOrderReverse(名字比较固定为 default:大小写混排 + 数字段按数值)。
// BDD: src/__tests__/explorer-sort-order/

import type { FileEntry } from '@/lib/fs/types';
import { compareFileExtensions, compareFileNames } from '../../../electron/shared/compare-file-names';

export const EXPLORER_SORT_ORDERS = ['default', 'mixed', 'filesFirst', 'type', 'modified'] as const;
export type ExplorerSortOrder = (typeof EXPLORER_SORT_ORDERS)[number];
export const EXPLORER_SORT_ORDER_DEFAULT: ExplorerSortOrder = 'default';

/** 设置值归一(手改设置文件写进来的未知值 → default)。 */
export function normalizeSortOrder(value: unknown): ExplorerSortOrder {
  return (EXPLORER_SORT_ORDERS as readonly unknown[]).includes(value) ? (value as ExplorerSortOrder) : 'default';
}

/** 两个同目录子项的先后(VSCode FileSorter.compare,去掉多根与 reverse 分支)。 */
export function compareExplorerEntries(a: FileEntry, b: FileEntry, order: ExplorerSortOrder): number {
  // 目录与文件的先后
  switch (order) {
    case 'type':
      if (a.isDirectory && !b.isDirectory) return -1;
      if (b.isDirectory && !a.isDirectory) return 1;
      if (a.isDirectory && b.isDirectory) return compareFileNames(a.name, b.name);
      break;
    case 'filesFirst':
      if (a.isDirectory && !b.isDirectory) return 1;
      if (b.isDirectory && !a.isDirectory) return -1;
      break;
    case 'mixed':
      break;
    default: // 'default' / 'modified'
      if (a.isDirectory && !b.isDirectory) return -1;
      if (b.isDirectory && !a.isDirectory) return 1;
      break;
  }
  // 同类之间
  switch (order) {
    case 'type':
      return compareFileExtensions(a.name, b.name);
    case 'modified': {
      // 最近修改的在前。与 VSCode 的差异:缺 mtime(列目录时 stat 失败)的排在最后 —— VSCode 原式在一方缺失时
      // 两个方向都返回 -1,比较不自洽,排序结果随输入顺序变。
      const ma = a.mtime ?? -Infinity;
      const mb = b.mtime ?? -Infinity;
      if (ma !== mb) return ma < mb ? 1 : -1;
      return compareFileNames(a.name, b.name);
    }
    default:
      return compareFileNames(a.name, b.name);
  }
}

/**
 * 按排序方式排好同一目录的子项;已是这个顺序 → 原样返回(listDir 按 default 排过,通常不用再排);不改入参。default 也须在这里按
 * renderer 的 collator 核对:main 进程与 renderer 的默认语言可以不同(系统语言 ko、从 Finder 启动时 main 是 en-US),main 排出的
 * CJK 名字顺序与其它排序方式 / Quick Open 不一致,且随启动方式变(VSCode 所有排序都在 renderer 用同一个 collator)。
 */
export function sortExplorerEntries(entries: readonly FileEntry[], order: ExplorerSortOrder): readonly FileEntry[] {
  let sorted = true;
  for (let i = 1; i < entries.length && sorted; i++) sorted = compareExplorerEntries(entries[i - 1]!, entries[i]!, order) <= 0;
  return sorted ? entries : [...entries].sort((a, b) => compareExplorerEntries(a, b, order));
}
