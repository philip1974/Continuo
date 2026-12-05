// @vitest-environment jsdom

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { resetDebugStoreForTest, useDebugStore } from '../../stores/debug.store';
import { debugDecorationsExtension } from '../../panels/Editor/decorations/debug-decorations';
import { startDebugDecorationSync } from '../../panels/Editor/decorations/debug-decoration-sync';
import type { DebugSessionShadow } from '../../stores/debug.store';

const createdViews: EditorView[] = [];
let stopSync: (() => void) | null = null;

beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      value: () => [],
    });
  }
});

afterEach(() => {
  stopSync?.();
  stopSync = null;
  for (const view of createdViews.splice(0)) view.destroy();
  document.body.replaceChildren();
  resetDebugStoreForTest();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    mode: 'source',
    viewRefs: new Map(),
  });
});

function createView(tabId: string, filePath: string, realPath?: string): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: 'one\ntwo\nthree\nfour\n',
      extensions: [debugDecorationsExtension()],
    }),
    parent,
  });
  createdViews.push(view);
  useEditorStore.setState((state) => ({
    tabs: [...state.tabs, createTab(filePath, view.state.doc.toString(), realPath)],
    activeTabId: tabId,
    viewRefs: new Map(state.viewRefs).set(tabId, view),
  }));
  return view;
}

function session(
  id: string,
  patch: Partial<DebugSessionShadow>,
): DebugSessionShadow {
  return {
    id,
    breakpoints: [],
    frames: [],
    scopes: [],
    variableRefs: new Map(),
    lastStoppedOrder: 0,
    ...patch,
  };
}

describe('topic51 Op6 · debug decoration sync', () => {
  it('syncs matching breakpoints to the gutter and active stopped location to exec-line', () => {
    const view = createView('/repo/a.ts', '/repo/a.ts');
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          session('s1', {
            breakpoints: [
              { file: '/repo/a.ts', line: 2, verified: true },
              { file: '/repo/b.ts', line: 3, verified: true },
            ],
            stopped: {
              reason: 'breakpoint',
              stopSeq: 1,
              file: '/repo/a.ts',
              line: 3,
            },
            lastStoppedOrder: 1,
          }),
        ],
      ]),
    });

    stopSync = startDebugDecorationSync();

    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-marker')).toHaveLength(1);
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeTruthy();
  });

  // 同步订阅整个 editor store;敲键(updateContent)也会触发。装饰没变就不该再给 view 派发事务。
  it('editor store 的无关更新(如内容变化)不重复派发装饰事务', () => {
    const view = createView('/repo/a.ts', '/repo/a.ts');
    useDebugStore.setState({
      activeSessionId: null,
      sessions: new Map([
        ['s1', session('s1', { breakpoints: [{ file: '/repo/a.ts', line: 2, verified: true }] })],
      ]),
    });
    stopSync = startDebugDecorationSync();
    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-marker')).toHaveLength(1);

    const dispatch = vi.spyOn(view, 'dispatch');
    useEditorStore.setState((state) => ({ tabs: [...state.tabs] })); // 模拟一次敲键后的 tabs 换新
    useEditorStore.setState({ mode: 'source' });
    expect(dispatch).not.toHaveBeenCalled();

    // 装饰真的变了 → 仍然派发
    useDebugStore.setState({
      sessions: new Map([
        ['s1', session('s1', { breakpoints: [{ file: '/repo/a.ts', line: 3, verified: true }] })],
      ]),
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    dispatch.mockRestore();
  });

  // 外部改盘 reload 会整篇替换文档,CodeMirror 把已有装饰映射成空;签名缓存不能因此认为「没变」而不重贴。
  it('文档被整体替换后,装饰按行号重新贴回', () => {
    const view = createView('/repo/a.ts', '/repo/a.ts');
    useDebugStore.setState({
      activeSessionId: null,
      sessions: new Map([
        ['s1', session('s1', { breakpoints: [{ file: '/repo/a.ts', line: 2, verified: true }] })],
      ]),
    });
    stopSync = startDebugDecorationSync();
    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-marker')).toHaveLength(1);

    // 真实时序:store 先通知(此时文档还没换),之后 React effect 才 dispatch 整篇替换,且不再有 store 通知。
    // 所以重贴必须由 view 自己在文档变化时完成,不能指望之后的 store 通知。
    useEditorStore.setState((state) => ({ tabs: [...state.tabs] }));
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: 'ONE\nTWO\nTHREE\nFOUR\n' },
    });
    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-marker')).toHaveLength(1);
    // 视图自己不映射行号,store 是唯一来源:断点随文本移动在 store 里只做一次(发起编辑的视图 / 磁盘重载,见
    // debug-user-controls/breakpoint-tracking.spec.tsx),再推回各视图。没经过那里的修改(如同一文档别的组套来的修改,
    // 移动已由发起方做过)不让红点各自再漂一次。
    view.dispatch({ changes: { from: 0, insert: 'ZERO\n' } });
    const marker = view.dom.querySelector('.cm-debug-breakpoint-marker')!;
    const gutterElements = Array.from(marker.closest('.cm-gutter')!.querySelectorAll('.cm-gutterElement'));
    const withMarker = gutterElements.filter((el) => el.querySelector('.cm-debug-breakpoint-marker'));
    expect(withMarker).toHaveLength(1);
    // store 里移动后(第 2 行 → 第 3 行)红点跟着到新行
    useDebugStore.setState({
      sessions: new Map([
        ['s1', session('s1', { breakpoints: [{ file: '/repo/a.ts', line: 3, verified: true }] })],
      ]),
    });
    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-marker')).toHaveLength(1);
  });

  it('clears exec-line after continued and terminated events remove stopped state', () => {
    const view = createView('/repo/a.ts', '/repo/a.ts');
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          session('s1', {
            stopped: {
              reason: 'breakpoint',
              stopSeq: 1,
              file: '/repo/a.ts',
              line: 2,
            },
            lastStoppedOrder: 1,
          }),
        ],
      ]),
    });
    stopSync = startDebugDecorationSync();
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeTruthy();

    useDebugStore.setState({
      activeSessionId: null,
      sessions: new Map([
        [
          's1',
          session('s1', {
            stopped: undefined,
            lastStoppedOrder: 1,
          }),
        ],
      ]),
    });
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeNull();

    useDebugStore.setState({ sessions: new Map(), activeSessionId: null });
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeNull();
  });

  // 第 281 轮 B 组:VSCode callStackEditorContribution 给所有会话已停下线程的顶帧加整行高亮,gutter 箭头只给聚焦的会话。
  it('多个会话同时停下:各会话的停止行都整行高亮,gutter 箭头只在当前会话的;会话继续后它的高亮清掉', () => {
    const a = createView('/repo/a.ts', '/repo/a.ts');
    const b = createView('/repo/b.ts', '/repo/b.ts');
    const stopped = (file: string, line: number, order: number) =>
      ({ stopped: { reason: 'breakpoint', stopSeq: order, file, line }, lastStoppedOrder: order }) as const;
    useDebugStore.setState({
      activeSessionId: 's2',
      sessions: new Map([
        ['s1', session('s1', stopped('/repo/a.ts', 3, 1))],
        ['s2', session('s2', stopped('/repo/b.ts', 2, 2))],
        ['s3', session('s3', stopped('/repo/a.ts', 1, 0))],
      ]),
    });
    stopSync = startDebugDecorationSync();
    const lineTexts = (view: EditorView) =>
      Array.from(view.dom.querySelectorAll('.cm-debug-exec-line')).map((el) => el.textContent);
    expect(lineTexts(a)).toEqual(['one', 'three']);
    expect(a.dom.querySelector('.cm-debug-exec-marker')).toBeNull();
    expect(lineTexts(b)).toEqual(['two']);
    expect(b.dom.querySelectorAll('.cm-debug-exec-marker')).toHaveLength(1);

    useDebugStore.setState((state) => ({
      sessions: new Map(state.sessions).set('s1', session('s1', { lastStoppedOrder: 1 })),
    }));
    expect(lineTexts(a)).toEqual(['one']);
    useDebugStore.setState((state) => {
      const sessions = new Map(state.sessions);
      sessions.delete('s3');
      return { sessions };
    });
    expect(lineTexts(a)).toEqual([]);
    expect(lineTexts(b)).toEqual(['two']);
  });

  it('skips markdown tabs and clears stale decorations for closed tabs', () => {
    const markdownView = createView('/repo/readme.md', '/repo/readme.md');
    const codeView = createView('/repo/a.ts', '/repo/a.ts');
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          session('s1', {
            breakpoints: [
              { file: '/repo/readme.md', line: 2, verified: true },
              { file: '/repo/a.ts', line: 2, verified: true },
            ],
            stopped: {
              reason: 'breakpoint',
              stopSeq: 1,
              file: '/repo/readme.md',
              line: 3,
            },
            lastStoppedOrder: 1,
          }),
        ],
      ]),
    });

    stopSync = startDebugDecorationSync();

    expect(markdownView.dom.querySelector('.cm-debug-breakpoint-marker')).toBeNull();
    expect(markdownView.dom.querySelector('.cm-debug-exec-line')).toBeNull();
    expect(codeView.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();

    // 走真实关闭路径(store action 会 bump chromeVersion);perf E4 起同步只在 viewRefs/chromeVersion
    // 变化时触发,生产代码不存在绕过 action 直接改 tabs 的写法。
    useEditorStore.getState().closeTab('/repo/a.ts');

    expect(codeView.dom.querySelector('.cm-debug-breakpoint-marker')).toBeNull();
    expect(codeView.dom.querySelector('.cm-debug-exec-line')).toBeNull();
  });

  it('uses path-cross pathEquals semantics for Windows case-insensitive matching', () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', {
      value: 'Win32',
      configurable: true,
    });
    try {
      const view = createView('C:\\Repo\\a.ts', 'C:\\Repo\\a.ts');
      useDebugStore.setState({
        activeSessionId: 's1',
        sessions: new Map([
          [
            's1',
            session('s1', {
              breakpoints: [{ file: 'c:\\repo\\a.ts', line: 2, verified: true }],
              stopped: {
                reason: 'breakpoint',
                stopSeq: 1,
                file: 'c:\\repo\\a.ts',
                line: 3,
              },
              lastStoppedOrder: 1,
            }),
          ],
        ]),
      });

      stopSync = startDebugDecorationSync();

      expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
      expect(view.dom.querySelector('.cm-debug-exec-line')).toBeTruthy();
    } finally {
      if (original) Object.defineProperty(navigator, 'platform', original);
      else delete (navigator as { platform?: string }).platform;
    }
  });

  // 经 /tmp(→ /private/tmp)或软链打开的 tab:filePath 是打开拼写,realPath 是读盘解析的真实路径。adapter 的
  // 帧 / 断点路径可能是真实路径拼写,匹配 filePath 或 realPath 任一侧都应命中(同 useExternalFileSync 的 symlink tab)。
  it('停靠行 / 断点路径为 tab 的 realPath 拼写时仍匹配到该 tab', () => {
    const view = createView('/tmp/proj/a.js', '/tmp/proj/a.js', '/private/tmp/proj/a.js');
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          session('s1', {
            breakpoints: [{ file: '/private/tmp/proj/a.js', line: 2, verified: true }],
            stopped: {
              reason: 'breakpoint',
              stopSeq: 1,
              file: '/private/tmp/proj/a.js',
              line: 3,
            },
            lastStoppedOrder: 1,
          }),
        ],
      ]),
    });

    stopSync = startDebugDecorationSync();

    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeTruthy();
  });
});
