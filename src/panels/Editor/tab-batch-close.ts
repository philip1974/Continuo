// 批量关闭编辑器 tab(右键「关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭」,单个关闭同一路径)的推进逻辑。
// 只有 1 个脏 tab:逐个确认(保存 / 不保存 / 取消,确认前切到该 tab;VSCode editorGroupView.handleCloseConfirmation)。
// 多于 1 个:先弹一个合并框列出全部脏文件(VSCode showSaveConfirm「全部保存 / 不保存 / 取消」),「全部保存」= saveAll
// 进度,按顺序逐个保存、不再逐个问。全部处理完才一起关闭;任一处取消 / 失败 → 整批都不关。
// BDD: src/__tests__/tab-context-menu/

import type { TabChrome } from './EditorHeader';

/** 批量关闭的进度:rest = 还要确认的 tab(按顺序);closeIds = 确认完后要关闭的全部 tab。 */
export interface BatchClose {
  readonly rest: readonly string[];
  readonly closeIds: readonly string[];
  /** 合并框里选了「全部保存」:rest 里的脏 tab 直接保存,不再逐个确认。 */
  readonly saveAll?: boolean;
  /** 用户已在确认框里同意丢弃的 tab(「不保存」):关闭前仍脏也照关。 */
  readonly discard?: readonly string[];
}

export type BatchCloseStep =
  | { readonly kind: 'confirm'; readonly tab: TabChrome; readonly batch: BatchClose }
  | { readonly kind: 'close'; readonly ids: readonly string[] };

type CloseTab = Pick<TabChrome, 'id' | 'filePath' | 'dirty'>;

/**
 * id → tab。关闭按 id 关的是同 id 的第一个;万一同 id 出现多次(store 不变量保证不会,防御),任一个脏就按脏处理 ——
 * 宁可多问一次,不按另一个干净的同 id tab 判定而把脏的静默关掉。BDD: src/__tests__/explorer-move-over-unsaved/
 */
function closeTabsById(tabs: readonly CloseTab[]): Map<string, CloseTab> {
  const byId = new Map<string, CloseTab>();
  for (const tab of tabs) {
    const seen = byId.get(tab.id);
    if (seen === undefined) byId.set(tab.id, tab);
    else if (tab.dirty && !seen.dirty) byId.set(tab.id, { ...seen, dirty: true });
  }
  return byId;
}

/**
 * 下一步:rest 里下一个仍存在且脏的 tab → 确认它(batch 为确认之后的进度);没有 → 关闭 closeIds 中仍存在的 tab。
 */
export function nextBatchCloseStep(
  tabs: readonly CloseTab[],
  progress: BatchClose,
): BatchCloseStep {
  const byId = closeTabsById(tabs);
  for (let i = 0; i < progress.rest.length; i += 1) {
    const tab = byId.get(progress.rest[i]!);
    if (tab?.dirty) {
      return {
        kind: 'confirm',
        tab: { id: tab.id, filePath: tab.filePath, dirty: true },
        batch: { ...progress, rest: progress.rest.slice(i + 1) },
      };
    }
  }
  // 关闭前复查整批:仍脏而用户没同意丢弃的(确认框开着 / 保存 / 还原读盘期间才变脏、已被跳过或不在 rest 里)→ 逐个确认,
  // 不随批静默关掉。每个推进出口(不保存 / 保存后 / 覆盖 / 放弃并重新加载 / 框自动收起)都经这里。
  const late = progress.closeIds.filter((id) => byId.get(id)?.dirty === true && progress.discard?.includes(id) !== true);
  if (late.length > 0) {
    const tab = byId.get(late[0]!)!;
    return {
      kind: 'confirm',
      tab: { id: tab.id, filePath: tab.filePath, dirty: true },
      batch: { ...progress, rest: late.slice(1) },
    };
  }
  return { kind: 'close', ids: progress.closeIds.filter((id) => byId.has(id)) };
}

/**
 * 逐个关闭的顺序:活动 tab(在批内时)挪到最后,其余保持原序。先关活动的会让组按 MRU 临时激活同批里的下一个再关掉,
 * 导航历史记下这个没去过的文件(第一次后退落到它)。VSCode editorGroupView doCloseEditors / doCloseAllEditors 同样先关
 * 非活动编辑器、最后关活动编辑器。⇧⌘T 按关闭倒序插回,任何关闭顺序都还原原排列。BDD: src/__tests__/editor-navigation-history/
 */
export function activeClosedLast(ids: readonly string[], activeId: string | null): readonly string[] {
  if (activeId === null || !ids.includes(activeId)) return ids;
  return [...ids.filter((id) => id !== activeId), activeId];
}

/** 这批里仍存在且脏的 tab(按 rest 顺序):多于 1 个时先弹合并确认框。 */
export function dirtyTabsInBatch(
  tabs: readonly CloseTab[],
  progress: BatchClose,
): Pick<TabChrome, 'id' | 'filePath'>[] {
  const byId = closeTabsById(tabs);
  return progress.rest.flatMap((id) => {
    const tab = byId.get(id);
    return tab?.dirty ? [{ id: tab.id, filePath: tab.filePath }] : [];
  });
}
