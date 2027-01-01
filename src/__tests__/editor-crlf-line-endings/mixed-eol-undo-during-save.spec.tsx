// @vitest-environment jsdom
// BDD: editor-crlf-line-endings / 混合换行文件编辑后保存,写盘 await 期间撤销回加载时的各行(此刻 originalContent 仍是混合原文,
//   编辑器交回了混合原文);写盘完成后磁盘已是统一行尾 → tab 内容应是统一行尾(LF)的全文,再 ⌘S 写统一行尾。现状 content 仍是
//   混合原文且脏,⌘S 把统一过的文件重新写成混合换行。VSCode 加载即统一行尾(PieceTreeTextBufferBuilder normalizeEOL),
//   撤销回加载版本得到统一行尾的各行,保存写统一行尾。(边界审计第 318 轮,6b6c42303 修得不全)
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

function Host() {
  const t = useEditorStore((s) => s.tabs.find((x) => x.id === PATH));
  if (!t) return null;
  return (
    <CodeEditor
      tabId={PATH}
      value={t.content}
      reloadEpoch={t.reloadEpoch ?? 0}
      fileName="a.ts"
      onChange={(v) => useEditorStore.getState().updateContent(PATH, v)}
    />
  );
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null });
  clearEditorViewStates();
});
afterEach(() => cleanup());

describe('混合换行文件:写盘期间撤销回加载时的各行', () => {
  it('写盘完成后 tab 内容是统一行尾(LF)的全文,不是混合原文', () => {
    const original = 'a\r\nb\nc\n'; // 1 个 CRLF、2 个 LF → 多数 LF
    useEditorStore.getState().openTab(createTab(PATH, original));
    render(<Host />);
    const view = useEditorStore.getState().viewRefs.get(PATH) as EditorView;

    act(() => view.dispatch({ changes: { from: 1, insert: 'x' }, userEvent: 'input.type' }));
    const saving = tab().content; // 保存取的快照:'ax\nb\nc\n'
    expect(saving).toBe('ax\nb\nc\n');

    // 写盘 await 期间撤销
    act(() => {
      undo(view);
    });
    // 写盘成功(磁盘 = 统一为 LF 的快照)
    act(() => useEditorStore.getState().markSaved(PATH, saving));

    expect(tab().content).toBe('a\nb\nc\n');
    expect(tab().dirty).toBe(true);
  });
});
