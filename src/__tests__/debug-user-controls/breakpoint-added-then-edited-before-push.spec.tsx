// @vitest-environment jsdom
// BDD: debug-user-controls / 点 gutter 新增断点后、main 推回 user-breakpoints-changed 之前就编辑(断点行之前插入一行):断点应随文本移动到新行(边界审计第 213 轮)
//(VSCode addBreakpoints 同步进模型、装饰随即跟踪文本)。此前 renderer 不就地新增,计算移动时没有这一行,main 的断点停在原行号。
import { vi } from 'vitest';

// main 的用户断点列表(按收到的请求依次改,同 DebugService.setUserBreakpoint / moveUserBreakpoints)
const h = vi.hoisted(() => {
  const main: { file: string; line: number }[] = [];
  return {
    main,
    moveUserBreakpoints: vi.fn(async (input: { file: string; moves: { from: number; to: number }[] }) => {
      const moves = new Map(input.moves.map((m) => [m.from, m.to]));
      for (const bp of main) if (bp.file === input.file) bp.line = moves.get(bp.line) ?? bp.line;
      return { ok: true as const, data: main.map((bp) => ({ ...bp })) as unknown };
    }),
    setUserBreakpoint: vi.fn(async (input: { file: string; line: number; enabled: boolean }) => {
      if (input.enabled) main.push({ file: input.file, line: input.line });
      return { ok: true as const, data: undefined };
    }),
  };
});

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
import { resetDebugStoreForTest, useDebugStore } from '../../stores/debug.store';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { startDebugDecorationSync } from '../../panels/Editor/decorations/debug-decoration-sync';
import { toggleBreakpointInView } from '../../panels/Editor/decorations/breakpoint-gutter-toggle';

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
  h.main.length = 0;
});

describe('点 gutter 新增断点后立即编辑', () => {
  it('main 推回之前在断点行之前插入一行:断点落在原来那行代码的新行号上', async () => {
    open(1);
    const view = viewOf('editor');
    expect(view.state.doc.line(5).text).toBe('add(2, 3);');
    toggleBreakpointInView(view, 5);
    expect(h.setUserBreakpoint).toHaveBeenCalledWith({ file: F, line: 5, enabled: true });
    // main 的 user-breakpoints-changed 还没送达:文首插入一行
    type(view, 0, '// note\n');
    expect(view.state.doc.line(6).text).toBe('add(2, 3);');
    // main 推回它此刻的完整列表
    await act(async () => {
      await useDebugStore.getState().ingestEvent({
        type: 'user-breakpoints-changed',
        breakpoints: h.main.map((bp) => ({ ...bp })),
      });
    });
    expect(h.main.map((bp) => bp.line)).toEqual([6]);
    expect(userLines()).toEqual([6]);
  });
});
