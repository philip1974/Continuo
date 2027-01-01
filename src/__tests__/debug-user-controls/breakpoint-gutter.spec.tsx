// @vitest-environment jsdom
// 点编辑器断点 gutter 切换断点(VSCode 单击 glyph margin);无会话时红点来自用户断点。见同目录 README。
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ setUserBreakpoint: vi.fn(async () => ({ ok: true as const, data: undefined })) }));
vi.mock('../../lib/co-api', () => ({ coApi: { debug: { setUserBreakpoint: h.setUserBreakpoint } } }));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { resetDebugStoreForTest, useDebugStore, type DebugSessionShadow } from '../../stores/debug.store';
import { debugDecorationsExtension } from '../../panels/Editor/decorations/debug-decorations';
import { startDebugDecorationSync } from '../../panels/Editor/decorations/debug-decoration-sync';
import { breakpointGutterToggle, toggleBreakpointInView } from '../../panels/Editor/decorations/breakpoint-gutter-toggle';
import { setLocale } from '../../i18n';
import { prepareAnnouncer, resetAnnouncerForTests } from '../../lib/announce';

const views: EditorView[] = [];
let stopSync: (() => void) | null = null;

beforeAll(() => {
  if (!Range.prototype.getClientRects) Object.defineProperty(Range.prototype, 'getClientRects', { value: () => [] });
});

afterEach(() => {
  stopSync?.();
  stopSync = null;
  for (const view of views.splice(0)) view.destroy();
  // 连同排定中的改投检查一并取消(只清 body 时,本用例刚播的会在 50ms 后改投进下一个用例)
  resetAnnouncerForTests();
  document.body.replaceChildren();
  resetDebugStoreForTest();
  useEditorStore.setState({ tabs: [], activeTabId: null, viewRefs: new Map() });
  vi.clearAllMocks();
});

function createView(filePath: string, realPath?: string): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: 'one\ntwo\nthree\nfour\n',
      extensions: [debugDecorationsExtension(), breakpointGutterToggle(() => filePath)],
    }),
    parent,
  });
  views.push(view);
  const tab = createTab(filePath, view.state.doc.toString(), realPath);
  useEditorStore.setState((state) => ({
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
    viewRefs: new Map(state.viewRefs).set(tab.id, view),
  }));
  return view;
}

const markers = (view: EditorView) => view.dom.querySelectorAll('.cm-debug-breakpoint-marker').length;

function session(breakpoints: DebugSessionShadow['breakpoints']): DebugSessionShadow {
  return { id: 's1', breakpoints, frames: [], scopes: [], variableRefs: new Map(), lastStoppedOrder: 0 };
}

describe('断点 gutter 切换', () => {
  it('单击 gutter 列 → 该行新增用户断点(左键;行号 / 正文不触发)', () => {
    const view = createView('/repo/app.js');
    const gutter = view.dom.querySelector('.cm-breakpoint-gutter')!;
    gutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientY: 0 }));
    expect(h.setUserBreakpoint).toHaveBeenCalledWith({ file: '/repo/app.js', line: 1, enabled: true });
    h.setUserBreakpoint.mockClear();
    gutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2, clientY: 0 }));
    view.contentDOM.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientY: 0 }));
    expect(h.setUserBreakpoint).not.toHaveBeenCalled();
  });

  // 第 95 轮:最后一行之下的 gutter 空白(文件不满一屏)—— 位置被夹到末行,在末行加 / 删断点
  it('单击最后一行之下的 gutter 空白 → 不切换(VSCode isAfterLines)', () => {
    const view = createView('/repo/app.js');
    const gutter = view.dom.querySelector('.cm-breakpoint-gutter')!;
    gutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientY: 100000 }));
    expect(h.setUserBreakpoint).not.toHaveBeenCalled();
  });

  // VSCode breakpointEditorContribution:`rightButton || (isMacintosh && leftButton && ctrlKey)` 交给 gutter 右键菜单,不切换。
  it('macOS 上 ⌃+单击 gutter 是右键(弹菜单),不切换断点;其它平台 ⌃+单击照常切换', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const view = createView('/repo/app.js');
      const gutter = view.dom.querySelector('.cm-breakpoint-gutter')!;
      gutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: true, clientY: 0 }));
      expect(h.setUserBreakpoint).not.toHaveBeenCalled();
      platform.mockReturnValue('Win32');
      gutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: true, clientY: 0 }));
      expect(h.setUserBreakpoint).toHaveBeenCalledWith({ file: '/repo/app.js', line: 1, enabled: true });
    } finally {
      platform.mockRestore();
    }
  });

  it('无会话:红点显示用户断点;点已有红点的行 → 删除', () => {
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    useDebugStore.setState({ userBreakpoints: [{ file: '/repo/app.js', line: 2 }] });
    expect(markers(view)).toBe(1);
    toggleBreakpointInView(view, 2);
    expect(h.setUserBreakpoint).toHaveBeenCalledWith({ file: '/repo/app.js', line: 2, enabled: false });
  });

  // 第 180 轮 B 组:VSCode debugService addBreakpoints / removeBreakpoints aria.status
  it('增删断点播报「Added / Removed breakpoint, line N, file 路径」(zh / ko 取 VSCode 语言包)', () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    toggleBreakpointInView(view, 3);
    useDebugStore.setState({ userBreakpoints: [{ file: '/repo/app.js', line: 3 }] });
    toggleBreakpointInView(view, 3);
    setLocale('zh');
    toggleBreakpointInView(view, 2);
    setLocale('ko');
    toggleBreakpointInView(view, 3);
    setLocale('en');
    expect(spoken()).toEqual([
      'Added breakpoint, line 3, file /repo/app.js',
      'Removed breakpoint, line 3, file /repo/app.js',
      '已添加断点，行 2，文件 /repo/app.js',
      '중단점, 줄 3, 파일 /repo/app.js을(를) 제거했습니다.',
    ]);
  });

  // 第 181 轮:播报只跟随用户断点集合的真实变化(VSCode 播报跟在 model 真正新增 / 删除之后)
  it('点击没改变用户断点(请求行被校正走后再点请求行 / 已达 1000 条上限)→ 不播「已添加」', () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    useDebugStore.setState({
      userBreakpoints: [{ file: '/repo/app.js', line: 2 }],
      sessions: new Map([['s1', session([{ file: '/repo/app.js', line: 3, verified: true }])]]),
    });
    toggleBreakpointInView(view, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/app.js', line: 2, enabled: true });
    useDebugStore.setState({
      sessions: new Map(),
      userBreakpoints: Array.from({ length: 1000 }, (_, i) => ({ file: '/repo/other.js', line: i + 1 })),
    });
    toggleBreakpointInView(view, 4);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/app.js', line: 4, enabled: true });
    expect(spoken()).toEqual([]);
  });

  // 第 182 轮:main 只按规范化后的同一路径去重(符号链接 tab 的 filePath 与真实路径各算各的),播报判断同一口径
  it('符号链接 tab 与真实路径 tab 的用户断点各自独立:另一侧已有该行用户断点时,点击仍播「已添加」', () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const link = createView('/repo/link.js', '/repo/app.js');
    const real = createView('/repo/app.js');
    // 用户断点 {app.js,2} 被 adapter 校正到第 3 行:两个 tab 的红点都在第 3 行,第 2 行没有红点
    useDebugStore.setState({
      userBreakpoints: [{ file: '/repo/app.js', line: 2 }],
      sessions: new Map([['s1', session([{ file: '/repo/app.js', line: 3, verified: true }])]]),
    });
    toggleBreakpointInView(real, 2); // 真实路径 tab:已是用户断点,不变 → 不播
    toggleBreakpointInView(link, 2); // 符号链接 tab:main 新增 {link.js,2} → 播
    useDebugStore.setState({ userBreakpoints: [{ file: '/repo/link.js', line: 2 }] });
    toggleBreakpointInView(real, 2); // 反过来:main 新增 {app.js,2} → 播
    toggleBreakpointInView(link, 2); // 已是用户断点 → 不播
    expect(h.setUserBreakpoint.mock.calls).toEqual(
      ['/repo/app.js', '/repo/link.js', '/repo/app.js', '/repo/link.js'].map((file) => [{ file, line: 2, enabled: true }]),
    );
    expect(spoken()).toEqual(['Added breakpoint, line 2, file /repo/link.js', 'Added breakpoint, line 2, file /repo/app.js']);
  });

  // 无会话:用户断点只显示在路径(规范化后)完全相同的 tab 上,与点击判断、main 增删同一口径(VSCode 断点按 URI 精确匹配,
  // 不解析符号链接)。此前符号链接 tab 按 realPath 显示真实路径的用户断点,点它播「已删除」而 main 什么也不删。
  it('无会话:符号链接 tab 不显示真实路径上的用户断点;点该行是新增(播「已添加」),再点删除自己的(播「已删除」)', () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const link = createView('/repo/link.js', '/repo/app.js');
    const real = createView('/repo/app.js');
    useDebugStore.setState({ userBreakpoints: [{ file: '/repo/app.js', line: 2 }] });
    expect(markers(real)).toBe(1);
    expect(markers(link)).toBe(0);
    toggleBreakpointInView(link, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/link.js', line: 2, enabled: true });
    // main 新增 {link.js,2}:两个 tab 各显示自己的
    useDebugStore.setState({
      userBreakpoints: [
        { file: '/repo/app.js', line: 2 },
        { file: '/repo/link.js', line: 2 },
      ],
    });
    expect(markers(link)).toBe(1);
    expect(markers(real)).toBe(1);
    toggleBreakpointInView(link, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/link.js', line: 2, enabled: false });
    // main 只删 {link.js,2}:真实路径 tab 的红点仍在,符号链接 tab 的没了
    useDebugStore.setState({ userBreakpoints: [{ file: '/repo/app.js', line: 2 }] });
    expect(markers(link)).toBe(0);
    expect(markers(real)).toBe(1);
    expect(spoken()).toEqual(['Added breakpoint, line 2, file /repo/link.js', 'Removed breakpoint, line 2, file /repo/link.js']);
  });

  // 会话断点按真实文件分组(js-debug 按真实路径匹配脚本):组以符号链接拼写登记时 main 同时推真实路径(realFile),两种拼写的
  // tab 都显示该组红点、点击都走删除(main removeBreakpoint 按真实路径分组删)。此前真实路径 tab 不显示,点击新增后红点也不出现、
  // 再点删不掉。
  it('有会话:会话断点组以任一拼写登记,符号链接 tab 与真实路径 tab 都显示红点;点击删除并播「已删除」', () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const link = createView('/repo/link.js', '/repo/app.js');
    const real = createView('/repo/app.js');
    useDebugStore.setState({
      sessions: new Map([
        ['s1', session([{ file: '/repo/link.js', realFile: '/repo/app.js', line: 2, verified: false }])],
      ]),
    });
    expect(markers(link)).toBe(1);
    expect(markers(real)).toBe(1);
    expect(real.dom.querySelectorAll('.cm-debug-breakpoint-unverified').length).toBe(1);
    toggleBreakpointInView(real, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/app.js', line: 2, enabled: false });
    // 反之:组以真实路径登记,符号链接 tab(realPath)显示并删除
    useDebugStore.setState({ sessions: new Map([['s1', session([{ file: '/repo/app.js', line: 3, verified: true }])]]) });
    expect(markers(link)).toBe(1);
    expect(markers(real)).toBe(1);
    toggleBreakpointInView(link, 3);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/link.js', line: 3, enabled: false });
    expect(spoken()).toEqual(['Removed breakpoint, line 2, file /repo/app.js', 'Removed breakpoint, line 3, file /repo/link.js']);
  });

  it('有会话:红点显示会话断点(校正后的行),用户断点不重复显示;点校正后的行 → 删除', () => {
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    useDebugStore.setState({
      userBreakpoints: [{ file: '/repo/app.js', line: 2 }],
      sessions: new Map([['s1', session([{ file: '/repo/app.js', line: 3, verified: true }])]]),
    });
    expect(markers(view)).toBe(1);
    toggleBreakpointInView(view, 3);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/app.js', line: 3, enabled: false });
    toggleBreakpointInView(view, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/repo/app.js', line: 2, enabled: true });
  });

  // 第 295 轮 A1 复审:换文件夹后旧文件夹的会话仍在运行(gutter 增删不再同步给它,a212dd7c)。此前只要有会话就只画会话断点:
  // 新文件夹里点 gutter 不出红点、再点仍是「新增」(读屏两次「已添加」、删不掉),断开旧会话后红点才冒出来。
  it('只有旧文件夹的会话(otherRootSessionIds):红点显示用户断点、点击照常增删,不按旧会话的断点判断', async () => {
    setLocale('en');
    prepareAnnouncer(document);
    const spoken = () =>
      [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
    stopSync = startDebugDecorationSync();
    const view = createView('/b/b.js');
    useDebugStore.setState({
      sessions: new Map([['s1', session([{ file: '/b/b.js', line: 3, verified: false }])]]),
    });
    await useDebugStore.getState().ingestEvent({ type: 'user-breakpoints-changed', breakpoints: [], otherRootSessionIds: ['s1'] });
    expect(markers(view)).toBe(0);
    toggleBreakpointInView(view, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/b/b.js', line: 2, enabled: true });
    await useDebugStore.getState().ingestEvent({
      type: 'user-breakpoints-changed',
      breakpoints: [{ file: '/b/b.js', line: 2 }],
      otherRootSessionIds: ['s1'],
    });
    expect(markers(view)).toBe(1);
    expect(view.dom.querySelectorAll('.cm-debug-breakpoint-unverified').length).toBe(0);
    toggleBreakpointInView(view, 2);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/b/b.js', line: 2, enabled: false });
    expect(spoken()).toEqual(['Added breakpoint, line 2, file /b/b.js', 'Removed breakpoint, line 2, file /b/b.js']);
    // 旧会话结束:仍显示用户断点,没有变化
    useDebugStore.setState({ sessions: new Map() });
    expect(markers(view)).toBe(1);
    // 切回旧会话的文件夹(不再列为别的根):按会话断点显示
    useDebugStore.setState({
      sessions: new Map([['s1', session([{ file: '/b/b.js', line: 3, verified: true }])]]),
    });
    await useDebugStore.getState().ingestEvent({ type: 'user-breakpoints-changed', breakpoints: [] });
    toggleBreakpointInView(view, 3);
    expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file: '/b/b.js', line: 3, enabled: false });
  });

  it('只有 JS / TS 文件(js mjs cjs jsx ts mts cts tsx)gutter 显示手形指针、点击切换;Markdown / JSON / CSS 等不显示、不切换', () => {
    for (const file of ['/repo/a.js', '/repo/a.MJS', '/repo/a.cjs', '/repo/a.jsx', '/repo/a.ts', '/repo/a.mts', '/repo/a.cts', '/repo/a.tsx']) {
      const view = createView(file);
      expect(view.dom.classList.contains('cm-breakpoints-allowed')).toBe(true);
      toggleBreakpointInView(view, 1);
      expect(h.setUserBreakpoint).toHaveBeenLastCalledWith({ file, line: 1, enabled: true });
    }
    h.setUserBreakpoint.mockClear();
    for (const file of ['/repo/README.md', '/repo/package.json', '/repo/style.css', '/repo/index.html', '/repo/main.py', '/repo/.js']) {
      const view = createView(file);
      expect(view.dom.classList.contains('cm-breakpoints-allowed')).toBe(false);
      toggleBreakpointInView(view, 1);
      view.dom
        .querySelector('.cm-breakpoint-gutter')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientY: 0 }));
    }
    expect(h.setUserBreakpoint).not.toHaveBeenCalled();
  });

  it('停在有断点的行:组合标记(箭头里嵌红点,红点不被盖住),读屏标签说明两者;其它行各自单独标记', () => {
    setLocale('en');
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    useDebugStore.setState({
      sessions: new Map([
        [
          's1',
          {
            ...session([
              { file: '/repo/app.js', line: 2, verified: true },
              { file: '/repo/app.js', line: 4, verified: true },
            ]),
            stopped: { reason: 'breakpoint', stopSeq: 1, file: '/repo/app.js', line: 2 },
            lastStoppedOrder: 1,
          },
        ],
      ]),
      activeSessionId: 's1',
    });
    const combined = view.dom.querySelectorAll('.cm-debug-exec-on-breakpoint');
    expect(combined).toHaveLength(1);
    expect(combined[0]!.getAttribute('aria-label')).toBe('Breakpoint, current execution line');
    // 第 2 行只有组合标记(没有单独的红点被箭头叠住),第 4 行是单独的红点
    expect(markers(view)).toBe(1);
    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')!.getAttribute('aria-label')).toBe('Breakpoint');
    expect(view.dom.querySelectorAll('.cm-debug-exec-marker')).toHaveLength(1);
  });

  // VSCode getBreakpointMessageAndIcon:调试进行中 && !verified → debug-breakpoint-unverified(灰色空心圆,
  // debugIcon.breakpointUnverifiedForeground);没有调试会话时断点照常是实心红点。
  it('调试进行中未验证的断点:灰色空心标记(读屏「未验证的断点」);任一会话已验证即实心;无会话时用户断点仍是实心', () => {
    setLocale('zh');
    stopSync = startDebugDecorationSync();
    const view = createView('/repo/app.js');
    const unverified = () =>
      Array.from(view.dom.querySelectorAll('.cm-debug-breakpoint-unverified')).map((el) => el.getAttribute('aria-label'));
    useDebugStore.setState({
      sessions: new Map([
        [
          's1',
          session([
            { file: '/repo/app.js', line: 1, verified: false, message: 'breakpoint.provisionalBreakpoint' },
            { file: '/repo/app.js', line: 2, verified: true },
            { file: '/repo/app.js', line: 3, verified: false },
          ]),
        ],
        [
          's2',
          { ...session([{ file: '/repo/app.js', line: 3, verified: true }]), id: 's2' },
        ],
      ]),
    });
    expect(markers(view)).toBe(3);
    expect(unverified()).toEqual(['未验证的断点']);
    const marker = view.dom.querySelector('.cm-debug-breakpoint-unverified') as HTMLElement;
    expect(marker.title).toBe('未验证的断点');
    // 会话结束:回到用户断点,不再区分
    useDebugStore.setState({ sessions: new Map(), userBreakpoints: [{ file: '/repo/app.js', line: 1 }] });
    expect(markers(view)).toBe(1);
    expect(unverified()).toEqual([]);
    setLocale('en');
  });
});
