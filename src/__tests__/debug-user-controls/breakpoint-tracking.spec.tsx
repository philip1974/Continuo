// @vitest-environment jsdom
// BDD:断点随文本移动(VSCode breakpointEditorContribution.onModelDecorationsChanged → debugService.updateBreakpoints)。
// 见同目录 README「4. 断点随文本移动 / 文件删除」。
import { vi } from 'vitest';

const h = vi.hoisted(() => ({
  moveUserBreakpoints: vi.fn(async (_input: { file: string; moves: { from: number; to: number }[] }) => ({
    ok: true as const,
    data: [] as unknown,
  })),
  setUserBreakpoint: vi.fn(async () => ({ ok: true as const, data: undefined })),
}));

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
    debug: { moveUserBreakpoints: h.moveUserBreakpoints, setUserBreakpoint: h.setUserBreakpoint },
  },
}));

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { EditorView } from '@codemirror/view';
import { createTab, groupActiveTabIdOf, useEditorStore } from '../../stores/editor.store';
import { resetDebugStoreForTest, useDebugStore, type DebugSessionShadow } from '../../stores/debug.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { startDebugDecorationSync } from '../../panels/Editor/decorations/debug-decoration-sync';
import { toggleBreakpointInView } from '../../panels/Editor/decorations/breakpoint-gutter-toggle';
import { ConflictDiffPanel } from '../../panels/Editor/ConflictDiffPanel';
import { CONFLICT_DIFF_TITLE_KEY } from '../../panels/Editor/conflict-diff-constants';

const F = '/w/app.js';
const PROGRAM = ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}', 'add(2, 3);', 'add(4, 5);', ''].join('\n');

function Group({ groupId }: { groupId: string }): ReactNode {
  const active = useEditorStore((s) => groupActiveTabIdOf(s, groupId));
  const tab = useEditorStore((s) => s.tabs.find((t) => t.id === active));
  if (!tab) return null;
  return (
    <EditorGroupIdContext.Provider value={groupId}>
      <div data-group={groupId}>
        <CodeEditor
          key={tab.id}
          tabId={tab.id}
          value={tab.content}
          reloadEpoch={tab.reloadEpoch ?? 0}
          fileName={tab.filePath}
          onChange={(v) => useEditorStore.getState().updateContent(tab.id, v)}
        />
      </div>
    </EditorGroupIdContext.Provider>
  );
}

function App(): ReactNode {
  const ids = useEditorStore((s) => s.groups.map((g) => g.id).join(','));
  return (
    <div>
      {ids.split(',').map((g) => (
        <Group key={g} groupId={g} />
      ))}
    </div>
  );
}

function viewOf(groupId: string): EditorView {
  const el = document.querySelector(`[data-group="${groupId}"] .cm-editor`);
  const view = el ? EditorView.findFromDOM(el as HTMLElement) : null;
  if (!view) throw new Error(`no view in ${groupId}`);
  return view;
}

const markers = (view: EditorView): number => view.dom.querySelectorAll('.cm-debug-breakpoint-marker').length;

const userLines = (): number[] => useDebugStore.getState().userBreakpoints.map((bp) => bp.line);

function open(groups: 1 | 2, content = PROGRAM): void {
  useEditorStore.getState().openTab(createTab(F, content));
  if (groups === 2) useEditorStore.getState().splitGroup('editor', 'editor:2', F);
  render(<App />);
}

function type(view: EditorView, from: number, insert: string, to = from): void {
  act(() => view.dispatch({ changes: { from, to, insert }, userEvent: 'input.type' }));
}

let stopSync: (() => void) | null = null;

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    mode: 'source',
    viewRefs: new Map(),
  });
  clearEditorViewStates();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  stopSync = startDebugDecorationSync();
});

afterEach(() => {
  cleanup();
  stopSync?.();
  stopSync = null;
  resetDebugStoreForTest();
  h.moveUserBreakpoints.mockClear();
  h.setUserBreakpoint.mockClear();
});

describe('同一文件开在多个编辑器组', () => {
  it('每组的视图都显示红点;在任一组点 gutter 都切换该文件的断点', () => {
    open(2);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }] });
    for (const g of ['editor', 'editor:2']) {
      expect(markers(viewOf(g)), g).toBe(1);
      toggleBreakpointInView(viewOf(g), 2);
    }
    expect(h.setUserBreakpoint).toHaveBeenCalledTimes(2);
    expect(h.setUserBreakpoint).toHaveBeenNthCalledWith(1, { file: F, line: 2, enabled: false });
    expect(h.setUserBreakpoint).toHaveBeenNthCalledWith(2, { file: F, line: 2, enabled: false });
  });
});

describe('编辑时断点随文本移动(VSCode updateBreakpoints)', () => {
  it('文首插入 3 行 → 第 5 行的断点移到第 8 行(仍在 add(2, 3);),告知 main 一次;下一次 launch 用新行', () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    type(viewOf('editor'), 0, 'const x = 1;\nconst y = 2;\nconst z = 3;\n');
    expect(userLines()).toEqual([8]);
    expect(viewOf('editor').state.doc.line(8).text).toBe('add(2, 3);');
    expect(h.moveUserBreakpoints).toHaveBeenCalledTimes(1);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: F, moves: [{ from: 5, to: 8 }] });
  });

  it('断点之后的编辑 / 行内编辑不动断点,也不发请求', () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }] });
    const view = viewOf('editor');
    type(view, view.state.doc.line(6).to, '\n// tail');
    type(view, view.state.doc.line(2).to, ' // why');
    expect(userLines()).toEqual([2]);
    expect(h.moveUserBreakpoints).not.toHaveBeenCalled();
  });

  it('在断点行首(缩进之前)回车 → 断点随该行下移;删掉断点所在的整行 → 落到删除处所在的行', () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }] });
    const view = viewOf('editor');
    type(view, view.state.doc.line(2).from, '\n');
    expect(userLines()).toEqual([3]);
    expect(view.state.doc.line(3).text).toBe('  const sum = a + b;');
    // 删掉第 3 行整行(连同换行):断点落在接上来的那一行(VSCode 装饰随删除收拢到删除处)
    type(view, view.state.doc.line(3).from, '', view.state.doc.line(4).from);
    expect(userLines()).toEqual([3]);
    expect(view.state.doc.line(3).text).toBe('  return sum;');
  });

  it('两个断点落到同一行 → 只留一个(VSCode sortAndDeDup)', () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }, { file: F, line: 3 }] });
    const view = viewOf('editor');
    // 删掉第 2 行整行:第 2 行的断点落在原第 3 行,与第 3 行的断点同一行
    type(view, view.state.doc.line(2).from, '', view.state.doc.line(3).from);
    expect(userLines()).toEqual([2]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: F, moves: [{ from: 3, to: 2 }] });
  });

  // 粘贴盖住多行是一次整段替换:此前段内的断点一律落到插入内容末尾、再去重,全选粘贴改过一处的同一份代码 → 只剩末行一个。
  // VSCode intervalTree nodeAcceptEdit:替换段里「删除与插入长度的较小者」以内的标记保持原偏移,超出的才落到插入末尾
  it('全选粘贴近似内容 / 选中几行粘贴同样行数 → 断点留在原行', () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }, { file: F, line: 3 }, { file: F, line: 5 }] });
    const view = viewOf('editor');
    type(view, 0, PROGRAM.replace('add(2, 3);', 'add(2, 30);'), view.state.doc.length);
    expect(userLines()).toEqual([2, 3, 5]);
    type(view, view.state.doc.line(2).from, '  const sum = b + a;\n  return sum + 0;\n}', view.state.doc.line(4).to);
    expect(userLines()).toEqual([2, 3, 5]);
  });

  it('同一文件开在两个编辑器组:在一组里编辑只移动一次、只告知 main 一次;两组红点都在新行', () => {
    open(2);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    type(viewOf('editor'), 0, 'const x = 1;\n');
    expect(userLines()).toEqual([6]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledTimes(1);
    for (const g of ['editor', 'editor:2']) {
      expect(viewOf(g).state.doc.line(6).text, g).toBe('add(2, 3);');
      expect(markers(viewOf(g)), g).toBe(1);
    }
    // 另一组里接着编辑:从已移动的行号继续移动
    type(viewOf('editor:2'), 0, 'const y = 2;\n');
    expect(userLines()).toEqual([7]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledTimes(2);
    expect(h.moveUserBreakpoints).toHaveBeenLastCalledWith({ file: F, moves: [{ from: 6, to: 7 }] });
  });

  it('有调试会话:各会话的断点(红点显示的是它们)同样随文本移动', () => {
    open(1);
    const session: DebugSessionShadow = {
      id: 's1',
      breakpoints: [{ file: F, line: 5, verified: true }],
      frames: [],
      scopes: [],
      variableRefs: new Map(),
      lastStoppedOrder: 0,
    };
    useDebugStore.setState({ sessions: new Map([['s1', session]]), userBreakpoints: [{ file: F, line: 5 }] });
    type(viewOf('editor'), 0, '\n\n');
    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints.map((bp) => bp.line)).toEqual([7]);
    expect(userLines()).toEqual([7]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: F, moves: [{ from: 5, to: 7 }] });
  });

  // 会话断点按真实文件分组(main moveSessionBreakpoints 按 realpath 找组):组以符号链接拼写登记(带 realFile)时,真实路径 tab
  // 里编辑同样移动它(红点显示在该 tab 上)
  it('有调试会话:以符号链接拼写登记的会话断点组,在真实路径 tab 里编辑同样随文本移动', () => {
    open(1);
    const session: DebugSessionShadow = {
      id: 's1',
      breakpoints: [{ file: '/w/link.js', realFile: F, line: 5, verified: true }],
      frames: [],
      scopes: [],
      variableRefs: new Map(),
      lastStoppedOrder: 0,
    };
    useDebugStore.setState({ sessions: new Map([['s1', session]]) });
    type(viewOf('editor'), 0, '\n\n');
    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints.map((bp) => bp.line)).toEqual([7]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: F, moves: [{ from: 5, to: 7 }] });
  });

  // 用户断点按记录的路径精确匹配(与 gutter 显示 / main moveUserBreakpoints 同一口径):符号链接 tab 里编辑只移动链接拼写的
  it('符号链接 tab 里编辑:只移动链接拼写的用户断点,真实路径上的不动', () => {
    const LINK = '/w/link.js';
    useEditorStore.getState().openTab(createTab(LINK, PROGRAM, F));
    render(<App />);
    useDebugStore.setState({
      userBreakpoints: [
        { file: F, line: 5 },
        { file: LINK, line: 6 },
      ],
    });
    type(viewOf('editor'), 0, '\n\n');
    expect(userLines()).toEqual([5, 8]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: LINK, moves: [{ from: 6, to: 8 }] });
  });

  it('没有断点的文件编辑时不发请求', () => {
    useEditorStore.getState().openTab(createTab('/w/notes.txt', 'a\nb\nc\n'));
    render(<App />);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 2 }] });
    type(viewOf('editor'), 0, 'x\n');
    expect(userLines()).toEqual([2]);
    expect(h.moveUserBreakpoints).not.toHaveBeenCalled();
  });

  // gutter 只在能设断点的扩展名上新增,但 agent 经 MCP 设的断点不限扩展名(无扩展名的 Node 脚本 bin/www):红点照样显示,
  // 此前却不随编辑移动(停在别的代码上)、gutter 上也点不掉(VSCode onModelDecorationsChanged 对带断点装饰的模型都回写)
  it('不能设断点的扩展名里已有的断点(agent 设的):照样随编辑移动,点红点删除;没有红点的行点了不新增', () => {
    const www = '/w/bin/www';
    useEditorStore.getState().openTab(createTab(www, '#!/usr/bin/env node\nconst a = 1;\nrun(a);\n'));
    render(<App />);
    useDebugStore.setState({ userBreakpoints: [{ file: www, line: 3 }] });
    type(viewOf('editor'), viewOf('editor').state.doc.line(2).from, '// x\n');
    expect(userLines()).toEqual([4]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: www, moves: [{ from: 3, to: 4 }] });
    toggleBreakpointInView(viewOf('editor'), 2);
    expect(h.setUserBreakpoint).not.toHaveBeenCalled();
    toggleBreakpointInView(viewOf('editor'), 4);
    expect(h.setUserBreakpoint).toHaveBeenCalledWith({ file: www, line: 4, enabled: false });
  });

  // Markdown 不画红点(装饰同步对它一律空):点 gutter 不能删掉看不见的断点、播「已删除」
  it('Markdown 里看不见的断点(agent 设的)点 gutter 不删除', () => {
    const md = '/w/README.md';
    useEditorStore.getState().openTab(createTab(md, '# t\ntext\n'));
    render(<App />);
    useDebugStore.setState({ userBreakpoints: [{ file: md, line: 2 }] });
    toggleBreakpointInView(viewOf('editor'), 2);
    expect(h.setUserBreakpoint).not.toHaveBeenCalled();
  });
});

describe('磁盘重载 / 还原:按新旧内容的差异移动(VSCode updateModel 按差异编辑)', () => {
  it('外部在文首加了 2 行 → 断点移到原代码的新位置;两组各自套用重载时不再重复移动', () => {
    open(2);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    act(() => useEditorStore.getState().reloadFromDisk(F, `// a\n// b\n${PROGRAM}`));
    expect(userLines()).toEqual([7]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledTimes(1);
    for (const g of ['editor', 'editor:2']) {
      expect(viewOf(g).state.doc.line(7).text, g).toBe('add(2, 3);');
    }
  });

  it('CRLF 文件同样按行移动', () => {
    open(1, PROGRAM.replace(/\n/g, '\r\n'));
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    act(() => useEditorStore.getState().reloadFromDisk(F, `// a\r\n${PROGRAM.replace(/\n/g, '\r\n')}`));
    expect(userLines()).toEqual([6]);
  });
});

describe('保存冲突对比面板里改「你的版本」', () => {
  it('断点同样随文本移动,只移动一次(编辑器视图随后按内容同步不再移动)', async () => {
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    render(<ConflictDiffPanel params={{ tabId: F, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'app.js' } }} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const mine = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-merge-b')!)!;
    type(mine, 0, '// one\n// two\n');
    expect(useEditorStore.getState().tabs[0]!.content.startsWith('// one\n// two\n')).toBe(true);
    expect(userLines()).toEqual([7]);
    expect(h.moveUserBreakpoints).toHaveBeenCalledTimes(1);
    expect(h.moveUserBreakpoints).toHaveBeenCalledWith({ file: F, moves: [{ from: 5, to: 7 }] });
    expect(viewOf('editor').state.doc.line(7).text).toBe('add(2, 3);');
    expect(markers(viewOf('editor'))).toBe(1);
  });
});

describe('与 main 对齐', () => {
  it('请求在途时到达的 user-breakpoints-changed(main 处理它之前的状态)不覆盖本地;最后一个应答为准', async () => {
    let resolve!: (value: { ok: true; data: unknown }) => void;
    h.moveUserBreakpoints.mockImplementationOnce(
      () => new Promise<{ ok: true; data: unknown }>((r) => (resolve = r)),
    );
    open(1);
    useDebugStore.setState({ userBreakpoints: [{ file: F, line: 5 }] });
    type(viewOf('editor'), 0, '\n');
    expect(userLines()).toEqual([6]);
    await act(() => useDebugStore.getState().ingestEvent({ type: 'user-breakpoints-changed', breakpoints: [{ file: F, line: 5 }] }));
    expect(userLines()).toEqual([6]);
    await act(async () => resolve({ ok: true, data: [{ file: F, line: 6 }, { file: '/w/other.js', line: 1 }] }));
    expect(useDebugStore.getState().userBreakpoints).toEqual([{ file: F, line: 6 }, { file: '/w/other.js', line: 1 }]);
    // 没有在途请求时照常整表替换
    await act(() => useDebugStore.getState().ingestEvent({ type: 'user-breakpoints-changed', breakpoints: [] }));
    expect(userLines()).toEqual([]);
  });
});
