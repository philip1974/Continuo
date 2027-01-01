// @vitest-environment jsdom
// BDD: debug-user-controls / 点 gutter 新增断点后连续编辑(边界审计第 214 轮):新增已应答但随编辑的移动还没应答(其间 main 的推送不覆盖本地)时再编辑,
// 断点仍应跟着那行代码走(VSCode 断点在模型里,装饰一直跟踪文本)。
import { vi } from 'vitest';

// main 的用户断点列表(按收到的请求依次改,同 DebugService.setUserBreakpoint / moveUserBreakpoints)
const h = vi.hoisted(() => {
  const main: { file: string; line: number }[] = [];
  // main 串行链:请求按到达顺序排队,测试逐个放行(放行时才按请求改 main 的列表并应答)
  const queue: Array<() => void> = [];
  return {
    main,
    queue,
    moveUserBreakpoints: vi.fn(
      (input: { file: string; moves: { from: number; to: number }[] }) =>
        new Promise<{ ok: true; data: unknown }>((resolve) => {
          queue.push(() => {
            const moves = new Map(input.moves.map((m) => [m.from, m.to]));
            for (const bp of main) if (bp.file === input.file) bp.line = moves.get(bp.line) ?? bp.line;
            resolve({ ok: true as const, data: main.map((bp) => ({ ...bp })) as unknown });
          });
        }),
    ),
    setUserBreakpoint: vi.fn(
      (input: { file: string; line: number; enabled: boolean }) =>
        new Promise<{ ok: true; data: undefined }>((resolve) => {
          queue.push(() => {
            if (input.enabled) main.push({ file: input.file, line: input.line });
            resolve({ ok: true as const, data: undefined });
          });
        }),
    ),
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
  h.queue.length = 0;
});

async function releaseNext(): Promise<void> {
  await act(async () => {
    h.queue.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('点 gutter 新增断点后连续编辑', () => {
  it('新增已应答、第一次移动还没应答时再编辑:断点仍跟着那行代码走', async () => {
    open(1);
    const view = viewOf('editor');
    toggleBreakpointInView(view, 5);
    // 第一次编辑:文首插入一行(移动请求排在新增之后)
    type(view, 0, '// a\n');
    // main 处理新增并推回(移动在途,推送不覆盖本地),新增应答
    await act(async () => {
      h.queue.shift()?.();
      await useDebugStore.getState().ingestEvent({
        type: 'user-breakpoints-changed',
        breakpoints: h.main.map((bp) => ({ ...bp })),
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    // 第一次移动还没应答:再在文首插入一行
    type(view, 0, '// b\n');
    expect(view.state.doc.line(7).text).toBe('add(2, 3);');
    while (h.queue.length > 0) await releaseNext();
    expect(h.main.map((bp) => bp.line)).toEqual([7]);
    expect(userLines()).toEqual([7]);
  });
});
