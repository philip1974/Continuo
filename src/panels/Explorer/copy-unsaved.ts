// 复制带上源的未保存修改(VSCode textFileEditorModelManager.ts onWillRunWorkingCopyFileOperation / onDidRunWorkingCopyFileOperation:
// MOVE 与 COPY 同一处理 —— 操作前对源本身及其下的脏模型记快照与编码,操作后在目标处以快照 + 该编码建模型,目标因此脏、源不动)。
// 移动由 editor.store renamePath 带走 tab;这里只管复制。
// BDD: src/__tests__/explorer-batch-transfer/(规则 12a)

import type { FsApi } from '@/lib/fs/api';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import { createTab, rewriteMovedPath, useEditorStore, withEncoding } from '@/stores/editor.store';
import { findEditorFileTabByPath } from '@/panels/Editor/editor-tab-lookup';
import { flushEditorWriteBacks } from '@/panels/Editor/editor-writeback-registry';
import { readEncodingOf, readOptionsForTab, tabEncodingOf } from '@/panels/Editor/editor-encoding';

export interface UnsavedCopy {
  /** 副本里对应的文件路径。 */
  readonly path: string;
  readonly content: string;
  readonly encoding: TextEncodingId;
  readonly encodingPinned: boolean;
  readonly pendingEncoding?: TextEncodingId;
}

/**
 * src 复制到 dest 后:src 本身或其下有未保存修改的 tab → 副本路径 + 内容快照 + 编码(VSCode getEncoding / createSnapshot)。
 * 取快照前先回写这些 tab 编辑器里尚未上抛的输入(Milkdown 防抖;与移动 renamePath → changeTabsWithWriteBack 同一回写),
 * 否则刚输入的内容(甚至「刚变脏」本身)不在 store 里,副本会缺。
 */
export function snapshotUnsavedCopies(src: string, dest: string): UnsavedCopy[] {
  flushEditorWriteBacks(
    useEditorStore.getState().tabs.filter((t) => rewriteMovedPath(t.filePath, src, dest) !== null).map((t) => t.id),
  );
  const out: UnsavedCopy[] = [];
  for (const t of useEditorStore.getState().tabs) {
    if (!t.dirty) continue;
    const path = rewriteMovedPath(t.filePath, src, dest);
    if (path === null) continue;
    out.push({
      path,
      content: t.content,
      encoding: tabEncodingOf(t),
      encodingPinned: t.encodingPinned === true,
      ...(t.pendingEncoding === undefined ? null : { pendingEncoding: t.pendingEncoding }),
    });
  }
  return out;
}

/**
 * 按快照在副本处建立脏 tab:读副本(源选定过编码则按它解码)建 tab 后台加入活动组,再把内容换成快照。
 * 副本路径上已有脏 tab → 保留(不覆盖用户的修改);已有干净 tab → 按磁盘重载后换成快照。读不了(过大 / 二进制等)→ 跳过。
 */
export async function restoreUnsavedCopies(
  copies: readonly UnsavedCopy[],
  fs: Pick<FsApi, 'readFile'>,
): Promise<void> {
  for (const c of copies) {
    const r = await fs.readFile(c.path, readOptionsForTab(c)).catch(() => null);
    if (r === null || !r.ok) continue;
    const store = useEditorStore.getState();
    const existing = findEditorFileTabByPath(store.tabs, c.path);
    if (existing?.dirty === true) continue;
    if (existing) {
      store.reloadFromDisk(existing.id, r.data, r.realPath, { discardChanges: true, encoding: readEncodingOf(r) });
    } else {
      const tab = withEncoding(createTab(c.path, r.data, r.realPath, readEncodingOf(r)), readEncodingOf(r), c.encodingPinned);
      store.openTab(tab, { activate: false, requestFocus: false });
    }
    const id = findEditorFileTabByPath(useEditorStore.getState().tabs, c.path)?.id;
    if (id === undefined) continue; // openTab 拒开(tab 数 / 路径长度上限)
    useEditorStore.getState().updateContent(id, c.content);
    if (c.pendingEncoding !== undefined) useEditorStore.getState().setPendingEncoding(id, c.pendingEncoding);
  }
}
