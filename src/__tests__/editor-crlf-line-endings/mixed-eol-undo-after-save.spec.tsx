// @vitest-environment jsdom
// BDD: editor-crlf-line-endings / 混合换行文件编辑并保存后(磁盘已是统一行尾),撤销回加载时的各行 → 回传按统一行尾拼接的全文,
//   不再交回加载时的混合原文。「撤销回原样交回原文」的前提是磁盘仍是那份原文;保存后磁盘已是统一行尾,再交回混合原文,⌘S 会把
//   统一过的文件重新写成混合换行(状态栏仍显示 LF)。VSCode 加载即统一行尾(PieceTreeTextBufferBuilder normalizeEOL),撤销回加载
//   版本得到的是统一行尾的各行,保存写统一行尾。(边界审计第 317 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const PATH = '/repo/src/a.ts';
const tab = () => useEditorStore.getState().tabs.find((t) => t.id === PATH)!;

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null });
  clearEditorViewStates();
});
afterEach(() => cleanup());

describe('混合换行文件:保存后撤销回加载时的各行', () => {
  it('回传统一行尾(LF)的全文,不交回混合原文', () => {
    const original = 'a\r\nb\nc\n'; // 1 个 CRLF、2 个 LF → 多数 LF
    useEditorStore.getState().openTab(createTab(PATH, original));
    render(
      <CodeEditor
        tabId={PATH}
        value={original}
        fileName="a.ts"
        onChange={(v) => useEditorStore.getState().updateContent(PATH, v)}
      />,
    );
    const view = useEditorStore.getState().viewRefs.get(PATH) as EditorView;

    act(() => view.dispatch({ changes: { from: 1, insert: 'x' }, userEvent: 'input.type' }));
    expect(tab().content).toBe('ax\nb\nc\n');

    // 保存成功:磁盘内容 = 统一为 LF 的全文
    act(() => useEditorStore.getState().markSaved(PATH, tab().content));
    expect(tab().dirty).toBe(false);

    act(() => {
      undo(view);
    });
    expect(tab().content).toBe('a\nb\nc\n');
    expect(tab().dirty).toBe(true);
  });
});
