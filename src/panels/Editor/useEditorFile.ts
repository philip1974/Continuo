// M-Editor Step E2:useEditorFile 薄壳 hook。
// 把 editor-file-actions 纯函数包装,注入 deps(coApi.fs),
// 暴露给 EditorPanel / FolderTree / DockShell。

import { useMemo } from 'react';
import { useEditorStore } from '@/stores/editor.store';
import {
  openFileByPath as openFileByPathImpl,
  saveFile as saveFileImpl,
  type FileOpResult,
  type OpenFileOptions,
  type OpenFileResult,
  type SaveFileOptions,
} from './editor-file-actions';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import { editorFileDeps } from './editor-file-deps';

/** saveActive 没有目标 tab(无编辑器 tab 时按 ⌘S):调用方静默(VSCode 同),不当保存失败提示。 */
export const NO_ACTIVE_TAB = 'NO_ACTIVE_TAB';

export interface EditorFileApi {
  /** Explorer 单击文件触发(opts.preview 见 OpenFileOptions). 返 IpcResult,UI 决定如何提示. */
  openFileByPath: (path: string, opts?: OpenFileOptions) => Promise<OpenFileResult>;
  /** Cmd+S 触发(tabId 缺省 = 活动 tab;编辑器组面板传本组的活动 tab). 磁盘被外部改过 → EDITOR_DISK_CHANGED. */
  saveActive: (tabId?: string) => Promise<FileOpResult>;
  /** 按 tabId 保存(自动保存 / 确认覆盖用,不依赖当前 active tab). */
  saveTab: (tabId: string, opts?: SaveFileOptions) => Promise<FileOpResult>;
}

export function useEditorFile(): EditorFileApi {
  return useMemo<EditorFileApi>(() => {
    const deps = editorFileDeps;
    return {
      openFileByPath: (path, opts) => openFileByPathImpl(path, deps, opts),
      saveActive: async (tabId) => {
        const id = tabId ?? useEditorStore.getState().activeTabId;
        if (!id) {
          return { ok: false, code: NO_ACTIVE_TAB, message: 'no active tab' };
        }
        // 先把编辑器里尚未上抛的输入(Milkdown 自适应延迟上抛窗口)同步写回 store,本次保存才包含最后几键。
        // 只回写要保存的 tab(回写会整篇序列化)。
        flushEditorWriteBacks([id]);
        return saveFileImpl(id, deps);
      },
      saveTab: (tabId, opts) => saveFileImpl(tabId, deps, opts),
    };
  }, []);
}
