// @vitest-environment jsdom
// CodeEditor 保留 CRLF 换行风格(见同目录 README)。
//
// 根因:CodeMirror 默认按 /\r\n?|\n/ 切行,而 doc.toString() 固定用 \n 拼接 → CRLF 文件
// 一次按键后 onChange 回传的全文全变 LF,与读盘原文 originalContent(\r\n)永不相等:
// 撤销回原样仍 dirty、关窗弹未保存、保存把整文件改成 LF。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const PATH = '/repo/src/a.ts';

function openAndRender(content: string) {
  useEditorStore.getState().openTab(createTab(PATH, content));
  const onChange = (v: string) => useEditorStore.getState().updateContent(PATH, v);
  const utils = render(
    <CodeEditor tabId={PATH} value={content} fileName="a.ts" onChange={onChange} />,
  );
  const view = useEditorStore.getState().viewRefs.get(PATH) as EditorView;
  expect(view).toBeTruthy();
  return { ...utils, view, onChange };
}

/** 走 basicSetup 自带的撤销快捷键(@codemirror/commands 非直接依赖,不直接 import)。 */
function undo(view: EditorView) {
  const isMac = /Mac/.test(navigator.platform);
  const ev = new KeyboardEvent('keydown', { key: 'z', metaKey: isMac, ctrlKey: !isMac });
  expect(runScopeHandlers(view, ev, 'editor')).toBe(true);
}

/** 重做(非 mac:Ctrl+Y;mac:⇧⌘Z)。 */
function redo(view: EditorView) {
  const isMac = /Mac/.test(navigator.platform);
  const ev = isMac
    ? new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true })
    : new KeyboardEvent('keydown', { key: 'y', ctrlKey: true });
  expect(runScopeHandlers(view, ev, 'editor')).toBe(true);
}

const tab = () => useEditorStore.getState().tabs.find((t) => t.id === PATH)!;

/** 切 tab 回来:同一 tab 按当前内容重挂(视图状态取自卸载时存下的缓存)。 */
function remount() {
  const onChange = (v: string) => useEditorStore.getState().updateContent(PATH, v);
  render(<CodeEditor tabId={PATH} value={tab().content} fileName="a.ts" onChange={onChange} />);
  const view = useEditorStore.getState().viewRefs.get(PATH) as EditorView;
  expect(view).toBeTruthy();
  return { view };
}

/** 模拟用户在第 1 行行尾打一个字符(进入撤销历史)。 */
function typeAtEndOfFirstLine(view: EditorView, ch: string) {
  const at = view.state.doc.line(1).to;
  view.dispatch({ changes: { from: at, insert: ch }, userEvent: 'input.type' });
}

beforeEach(() => {
  // jsdom 无 Range#getClientRects:卸载时视图状态快照量行高要用(同 editor-find-widget 等用例)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null });
  clearEditorViewStates();
});
afterEach(() => {
  cleanup();
});

describe('CodeEditor · CRLF 文件保留换行风格', () => {
  it('CRLF 文件:编辑后回传的全文仍是 CRLF(保存写盘即 CRLF)', () => {
    const { view } = openAndRender('a\r\nb\r\nc\r\n');
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\r\nb\r\nc\r\n');
    expect(tab().dirty).toBe(true);
  });

  it('CRLF 文件:改后撤销回原样 → 不再 dirty', () => {
    const { view } = openAndRender('a\r\nb\r\nc\r\n');
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().dirty).toBe(true);
    undo(view);
    expect(tab().content).toBe('a\r\nb\r\nc\r\n');
    expect(tab().dirty).toBe(false);
  });

  it('CRLF 文件:回车换行插入的是 CRLF', () => {
    const { view } = openAndRender('a\r\nb');
    view.dispatch({
      changes: { from: 1, insert: view.state.lineBreak },
      userEvent: 'input',
    });
    // 无论 lineBreak 是什么,文档按行切分后再以文件风格拼接
    expect(tab().content).toBe('a\r\n\r\nb');
  });

  it('CRLF 文件:粘贴 LF 多行文本 → 正常分行并以 CRLF 落盘', () => {
    const { view } = openAndRender('a\r\nb');
    view.dispatch({
      changes: { from: 1, insert: view.state.toText('\n1\n2') },
      userEvent: 'input.paste',
    });
    expect(view.state.doc.lines).toBe(4);
    expect(tab().content).toBe('a\r\n1\r\n2\r\nb');
  });

  it('LF 文件行为不变', () => {
    const { view } = openAndRender('a\nb\n');
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\nb\n');
    undo(view);
    expect(tab().dirty).toBe(false);
  });

  it('混合换行文件:编辑后按多数统一(CR 类换行不超过一半 → LF;VSCode PieceTreeTextBufferBuilder._getEOL)', () => {
    const { view } = openAndRender('a\r\nb\nc');
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\nb\nc');
  });

  it('混合换行文件:CR 类换行超过一半 → 编辑后统一为 CRLF', () => {
    const { view } = openAndRender('a\r\nb\r\nc\nd');
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\r\nb\r\nc\r\nd');
  });

  it('混合换行文件:改后撤销回原样 → 回传原文、不再 dirty(不会把磁盘改写成统一行尾)', () => {
    for (const original of ['a\r\nb\nc\r\n', 'a\r\nb\r\nc\nd']) {
      useEditorStore.setState({ tabs: [], activeTabId: null });
      cleanup();
      const { view } = openAndRender(original);
      typeAtEndOfFirstLine(view, 'X');
      expect(tab().dirty).toBe(true);
      undo(view);
      expect(tab().content).toBe(original);
      expect(tab().dirty).toBe(false);
    }
  });

  it('只含 CR 的文件:编辑后统一为 CRLF(VSCode 无 CR 行尾,CR 归 CRLF 一类);撤销回原样 → 原文、不 dirty', () => {
    const { view } = openAndRender('a\rb\rc');
    expect(view.state.doc.lines).toBe(3);
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\r\nb\r\nc');
    undo(view);
    expect(tab().content).toBe('a\rb\rc');
    expect(tab().dirty).toBe(false);
  });

  it('混合换行文件:更改行尾后撤销回原样 → 原文;不撤销则写统一行尾', () => {
    const { view, rerender, onChange } = openAndRender('a\r\nb\nc\r\n');
    // 外部把内容统一成 LF(如更改行尾序列直接改内容):文档行不变,之后撤销不得把原混合原文带回来
    useEditorStore.getState().updateContent(PATH, 'a\nb\nc\n');
    rerender(<CodeEditor tabId={PATH} value={'a\nb\nc\n'} fileName="a.ts" onChange={onChange} />);
    typeAtEndOfFirstLine(view, 'X');
    undo(view);
    expect(tab().content).toBe('a\nb\nc\n');
  });

  // 第一百三十三轮:混合换行原文此前只记在挂载实例的 ref 上,且缓存的视图状态按「按行尾拼接 === value」比对(混合原文恒不等):
  // 切 tab 重挂后撤销回原样仍脏、保存改写整篇;撤销回原文后切走再切回,撤销 / 重做历史整个丢掉。VSCode 的 model 不随编辑器切换销毁。
  it('混合换行文件:改后切走再切回(重挂)→ 撤销回原样仍回传原文、不 dirty', () => {
    const original = 'a\r\nb\nc\r\n';
    const first = openAndRender(original);
    typeAtEndOfFirstLine(first.view, 'X');
    expect(tab().content).toBe('aX\r\nb\r\nc\r\n');
    first.unmount();
    const { view } = remount();
    undo(view);
    expect(tab().content).toBe(original);
    expect(tab().dirty).toBe(false);
  });

  it('混合换行文件:撤销回原文后切走再切回 → 撤销 / 重做历史保留(重做回到修改)', () => {
    const original = 'a\r\nb\nc\r\n';
    const first = openAndRender(original);
    typeAtEndOfFirstLine(first.view, 'X');
    undo(first.view);
    expect(tab().content).toBe(original);
    first.unmount();
    const { view } = remount();
    redo(view);
    expect(tab().content).toBe('aX\r\nb\r\nc\r\n');
    undo(view);
    expect(tab().content).toBe(original);
    expect(tab().dirty).toBe(false);
  });

  it('混合换行文件:行尾已统一后切走再切回 → 撤销仍不回到混合原文', () => {
    const { view: first, rerender, onChange, unmount } = openAndRender('a\r\nb\nc\r\n');
    useEditorStore.getState().updateContent(PATH, 'a\r\nb\r\nc\r\n');
    rerender(<CodeEditor tabId={PATH} value={'a\r\nb\r\nc\r\n'} fileName="a.ts" onChange={onChange} />);
    typeAtEndOfFirstLine(first, 'X');
    unmount();
    const { view } = remount();
    undo(view);
    expect(tab().content).toBe('a\r\nb\r\nc\r\n');
  });

  it('混合换行文件:切走期间行尾被统一(没有挂着的视图,直接改内容)→ 切回后撤销不回到混合原文', () => {
    const first = openAndRender('a\r\nb\nc\r\n');
    first.unmount();
    useEditorStore.getState().updateContent(PATH, 'a\r\nb\r\nc\r\n');
    const { view } = remount();
    typeAtEndOfFirstLine(view, 'X');
    undo(view);
    expect(tab().content).toBe('a\r\nb\r\nc\r\n');
  });

  // 第一百三十四轮:外部重载是一步编辑(VSCode ModelService.updateModel),撤销重载回到的是统一行尾的旧行,不是加载时的混合原文。
  // 挂着的视图重载时清掉了原文记录;后台 tab 缓存的状态此前留着它,切回后撤销重载写回旧的混合原文 —— 两条路径须一致。
  it('混合换行文件:外部重载后撤销重载 → 按统一行尾回传(挂着 / 后台 tab 两条路径一致,不写回旧的混合原文)', () => {
    const original = 'a\r\nb\nc\r\n';
    const reloaded = 'x\r\ny\r\nz\r\n';
    // 挂着:视图随 reloadEpoch 套用重载
    const mounted = openAndRender(original);
    act(() => useEditorStore.getState().reloadFromDisk(PATH, reloaded));
    mounted.rerender(
      <CodeEditor tabId={PATH} value={reloaded} reloadEpoch={tab().reloadEpoch} fileName="a.ts" onChange={mounted.onChange} />,
    );
    undo(mounted.view);
    expect(tab().content).toBe('a\r\nb\r\nc\r\n');
    cleanup();

    // 后台:切到别的 tab 后被重载,缓存的状态就地套用;切回撤销
    useEditorStore.setState({ tabs: [], activeTabId: null });
    clearEditorViewStates();
    const first = openAndRender(original);
    first.unmount();
    useEditorStore.getState().openTab(createTab('/repo/src/b.ts', 'b'));
    act(() => useEditorStore.getState().reloadFromDisk(PATH, reloaded));
    const { view } = remount();
    expect(tab().content).toBe(reloaded);
    undo(view);
    expect(tab().content).toBe('a\r\nb\r\nc\r\n');
  });

  it('外部重读把 LF 换成 CRLF(及反向)→ 换行风格跟随新内容', () => {
    const { view, rerender, onChange } = openAndRender('a\nb');
    rerender(
      <CodeEditor tabId={PATH} value={'a\r\nb\r\nc'} fileName="a.ts" onChange={onChange} />,
    );
    expect(view.state.doc.lines).toBe(3);
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\r\nb\r\nc');

    rerender(<CodeEditor tabId={PATH} value={'q\nr'} fileName="a.ts" onChange={onChange} />);
    typeAtEndOfFirstLine(view, 'Y');
    expect(tab().content).toBe('qY\nr');
  });

  it('外部重读仅换行风格不同(行内容相同)→ 不整篇替换文档', () => {
    const { view, rerender, onChange } = openAndRender('a\nb');
    const before = view.state.doc;
    rerender(<CodeEditor tabId={PATH} value={'a\r\nb'} fileName="a.ts" onChange={onChange} />);
    expect(view.state.doc).toBe(before);
    typeAtEndOfFirstLine(view, 'X');
    expect(tab().content).toBe('aX\r\nb');
  });
  it('外部重读成 CRLF 内容时光标 clamp 按文档坐标(CRLF 计 1 位),不越界抛错', () => {
    const { view, rerender, onChange } = openAndRender('a\nb\nc');
    view.dispatch({ selection: { anchor: 5 } });
    expect(() =>
      rerender(<CodeEditor tabId={PATH} value={'a\r\nb'} fileName="a.ts" onChange={onChange} />),
    ).not.toThrow();
    expect(view.state.doc.toString()).toBe('a\nb');
    expect(view.state.selection.main.head).toBe(3);
  });
});
