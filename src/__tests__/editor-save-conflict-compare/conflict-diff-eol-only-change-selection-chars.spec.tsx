// @vitest-environment jsdom
// BDD: 保存冲突差异视图 / 状态栏「已选择 N」:原 tab 只改了行尾(CRLF→LF,文本内容不变)时,「你的版本」的已选字符数按新行尾重算
//   (换行由算 2 变成算 1)。依据:VSCode 更改行尾序列触发模型内容变化 → editorStatus 重算 getCharacterCountInRange(按模型 EOL);
//   代码编辑器(CodeEditor value 同步「只换了行尾」分支)已按新行尾重登记,差异视图的同一入口漏了。(边界审计第 367 轮)
import React from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { useEditorStore } from '@/stores/editor.store';
import { ConflictDiffPanel } from '@/panels/Editor/ConflictDiffPanel';
import { CONFLICT_DIFF_TITLE_KEY, conflictDiffPanelId } from '@/panels/Editor/conflict-diff-constants';
import { useEditorSelectionStatus } from '@/panels/Editor/editor-selection-status';
import { ThemeContext } from '@/theme/ThemeProvider';
import { setLocale } from '@/i18n';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));

vi.mock('@/lib/co-api', () => ({
  coApi: { fs: { readFile: mocks.readFile, onDirChanged: () => () => {} } },
}));
vi.mock('@/lib/announce', () => ({ announce: vi.fn() }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/panels/Editor/conflict-compare', () => ({ resolveConflict: vi.fn(async () => true) }));

const PATH = '/work/conflict.txt';

function renderPanel() {
  const params = { tabId: PATH, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'x' } } as const;
  return render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <ConflictDiffPanel params={params} />
    </ThemeContext.Provider>,
  );
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const mineView = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-merge-b')!)!;

beforeEach(() => {
  setLocale('zh');
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  mocks.readFile.mockResolvedValue({ ok: true, data: 'a\nbcd\n' });
  useEditorStore.setState({
    tabs: [{ id: PATH, filePath: PATH, content: 'a\r\nbcd\r\n', originalContent: 'orig', dirty: true }],
    activeTabId: PATH,
  });
});
afterEach(() => cleanup());

describe('状态栏已选字符数随行尾变化', () => {
  it('CRLF 选中跨行算 6;原 tab 改成 LF(内容不变)后算 5', async () => {
    renderPanel();
    await flush();
    const status = renderHook(() => useEditorSelectionStatus(PATH, conflictDiffPanelId(PATH)));
    act(() => mineView().dispatch({ selection: { anchor: 0, head: 5 } }));
    expect(status.result.current).toEqual({ line: 2, col: 4, selections: 1, chars: 6 });
    act(() => useEditorStore.getState().updateContent(PATH, 'a\nbcd\n'));
    await flush();
    expect(mineView().state.doc.toString()).toBe('a\nbcd\n');
    expect(status.result.current).toEqual({ line: 2, col: 4, selections: 1, chars: 5 });
  });
});
