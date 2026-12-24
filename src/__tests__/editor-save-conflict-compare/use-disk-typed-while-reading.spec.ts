// @vitest-environment jsdom
// BDD: editor-save-conflict-compare / 「使用磁盘版本」读盘在途时原文档又有输入:还原没套用 → 差异 tab 保留(边界审计第 139 轮复审)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { resolveConflict } from '../../panels/Editor/conflict-compare';
import { createTab, useEditorStore } from '../../stores/editor.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

const P = '/w/a.txt';
const tabOf = () => useEditorStore.getState().tabs.find((x) => x.id === P);
function deferredDeps() {
  let release!: (r: FsReadFileResult) => void;
  const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
  const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
  return { deps, release: (r: FsReadFileResult) => release(r) };
}
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

describe('revertFile 读盘在途', () => {
  it('1b 冲突比较「使用磁盘版本」:读盘期间输入 → 不应报成功(返回 true = 关掉差异 tab)', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    useEditorStore.getState().updateContent(P, 'mine');
    const { deps, release } = deferredDeps();
    const p = resolveConflict(P, 'editor', 'revert', deps);
    useEditorStore.getState().updateContent(P, 'mine + typed');
    release({ ok: true, data: 'theirs', encoding: 'utf8' });
    const ok = await p;
    expect({ ok, content: tabOf()?.content, dirty: tabOf()?.dirty }).toEqual({ ok: false, content: 'mine + typed', dirty: true });
  });
});
