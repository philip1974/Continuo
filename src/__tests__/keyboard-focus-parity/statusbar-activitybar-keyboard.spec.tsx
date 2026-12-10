// @vitest-environment jsdom
// BDD:F6 循环含活动栏(VSCode findVisibleNeighbour:编辑器 → … → 状态栏 → 活动栏 → 侧栏 → 编辑器);状态栏 / 活动栏 roving
// tabindex + 方向键(VSCode workbench.statusBar.focusPrevious / focusNext / focusFirst / focusLast / clearFocus、纵向 ActionBar)。
// 见同目录 README 第 8 条。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DockviewComponent, type DockviewApi } from 'dockview-react';
import { _resetLmApiForTest, captureLmApi } from '@/lib/co-api';
import { setLocale } from '@/i18n';
import { focusAdjacentPart } from '@/shell/focus-parts';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { StatusBar } from '@/shell/StatusBar';
import { IconSidebar } from '@/shell/IconSidebar';
import { handleRovingKeyDown, rovingItems, useRovingTabStops } from '@/lib/roving-toolbar';
import { useEditorStore } from '@/stores/editor.store';
import { coApp } from '@/plugins/co-app';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { WORKBENCH_STATUS_BAR_VISIBLE } from '@/plugins/settings/core-setting-specs';
import { useWorkspaceTrustStore } from '@/stores/workspace-trust.store';
import { useAgentAuthStore } from '@/stores/agent-auth.store';

const el = (x: string) => document.querySelector<HTMLElement>(`[data-x="${x}"]`)!;
/** 区域里的项:按钮与 role=button(状态栏工作区名 / 文件名 / 统计等无动作项同 VSCode 也是 role=button)。 */
const itemsOf = (root: Element) => [...root.querySelectorAll<HTMLElement>('button, [role="button"]')];
const stops = (root: Element) => itemsOf(root).filter((b) => b.getAttribute('tabindex') !== '-1');

/** 活动面板内容里一个可编辑区(F6 / Esc 的 dock 落点经 dock api 取)。 */
function fakeDock(element: HTMLElement) {
  const panel: Record<string, unknown> = { id: 'editor', view: { content: { element } } };
  panel.api = { id: 'editor', location: { type: 'grid' }, group: { panels: [panel] } };
  // 其余 api(事件订阅 / 查询)一律 no-op:onDid* 返回可 dispose 的空订阅,其它返回 undefined
  const api = new Proxy({ activePanel: panel, panels: [], groups: [] } as Record<string, unknown>, {
    get: (target, prop: string) =>
      prop in target ? target[prop] : prop.startsWith('onDid') ? () => ({ dispose: () => undefined }) : () => undefined,
  });
  setDockApi(api as unknown as DockviewApi);
}

beforeEach(() => {
  setLocale('en');
  useSettingsValuesStore.setState({ values: {} });
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', { value: {}, writable: true, configurable: true });
  captureLmApi();
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
});
afterEach(() => {
  cleanup();
  setDockApi(null);
  vi.unstubAllGlobals();
  delete (window as { api?: unknown }).api;
  document.body.innerHTML = '';
});

describe('F6 / ⇧F6 含活动栏', () => {
  function workbench() {
    document.body.innerHTML = `
      <aside data-workbench-part="activitybar"><button tabindex="-1" data-x="act-a">a</button><button tabindex="0" data-x="act-b">b</button></aside>
      <aside data-workbench-part="sidebar"><div role="treeitem" tabindex="0" data-x="row">r</div></aside>
      <div data-workbench-part="dock"><div data-x="content"><textarea data-x="editor"></textarea></div></div>
      <footer data-workbench-part="statusbar"><button tabindex="-1" data-x="st-a">a</button><button tabindex="0" data-x="st-b">b</button></footer>`;
    fakeDock(el('content'));
  }

  it('dock → 状态栏 → 活动栏 → 侧栏 → dock;落到区域的 roving 停靠点(上次聚焦的项)', () => {
    workbench();
    el('editor').focus();
    const seen: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      focusAdjacentPart(1);
      seen.push(document.activeElement!.getAttribute('data-x')!);
    }
    expect(seen).toEqual(['st-b', 'act-b', 'row', 'editor']);
  });

  it('⇧F6 反向:dock → 侧栏 → 活动栏 → 状态栏 → dock', () => {
    workbench();
    el('editor').focus();
    const seen: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      focusAdjacentPart(-1);
      seen.push(document.activeElement!.getAttribute('data-x')!);
    }
    expect(seen).toEqual(['row', 'act-b', 'st-b', 'editor']);
  });
});

describe('状态栏键盘(真实 StatusBar)', () => {
  function mount() {
    // 侧栏隐藏 → 状态栏多一个「显示侧栏」按钮:共 3 项(工作区名 / 侧栏已隐藏 / 复制 MCP 配置)
    useLayoutUiStore.setState({ sidebarOpen: false });
    // 真实 dockview 挂在 dock 区域里,活动面板内容是一个 textarea(Esc 的落点)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const dockPart = document.createElement('div');
    dockPart.setAttribute('data-workbench-part', 'dock');
    document.body.appendChild(dockPart);
    const editor = document.createElement('textarea');
    const dock = new DockviewComponent(dockPart, {
      createComponent: () => {
        const element = document.createElement('div');
        element.appendChild(editor);
        return { element, init: () => {} };
      },
    });
    dock.api.addPanel({ id: 'a', component: 'editor', title: 'A' });
    setDockApi(dock.api);
    const { container } = render(<StatusBar />);
    const footer = container.querySelector<HTMLElement>('[data-workbench-part="statusbar"]')!;
    return { footer, items: itemsOf(footer), editor };
  }

  it('整栏一个 Tab 停靠点;←/→(及 ↑/↓)在项之间移动并循环,Home / End 到首 / 末;停靠点跟随焦点', () => {
    const { footer, items } = mount();
    expect(items.length).toBe(3);
    expect(stops(footer)).toEqual([items[0]]);
    items[0]!.focus();
    fireEvent.keyDown(items[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(items[1]);
    expect(stops(footer)).toEqual([items[1]]);
    fireEvent.keyDown(items[1]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'End' });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
  });

  it('无动作的文字项(工作区名 / 文件名 / 统计 / 纯文字插件项)同 VSCode 是 role=button、在 roving 里,名称含其文字;Enter / Space 无动作', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    useLayoutUiStore.setState({ sidebarOpen: true });
    useEditorStore.setState({
      tabs: [{ id: '/w/x.md', filePath: '/w/x.md', content: 'a b\nc', originalContent: 'a', dirty: true }],
      activeTabId: '/w/x.md',
    });
    const disposeLeft = coApp.statusBar.register({ id: 'p.l', side: 'left', render: () => 'PLUGIN_TEXT' });
    const disposeRight = coApp.statusBar.register({ id: 'p.r', side: 'right', render: () => <button type="button">PLUGIN_BTN</button> });
    try {
      const { container } = render(<StatusBar />);
      const footer = container.querySelector<HTMLElement>('[data-workbench-part="statusbar"]')!;
      const names = rovingItems(footer).map((x) => x.textContent);
      // 工作区名、纯文字插件项、插件自带按钮(外层不再套 role=button)、复制 MCP、文件名(含未保存)、统计
      expect(names).toEqual(
        expect.arrayContaining(['w', 'PLUGIN_TEXT', 'PLUGIN_BTN', expect.stringMatching(/^x\.md/), expect.stringMatching(/^2 lines/)]),
      );
      expect(footer.querySelectorAll('[role="button"] button')).toHaveLength(0);
      for (const text of ['w', 'PLUGIN_TEXT']) {
        const x = rovingItems(footer).find((i) => i.textContent === text)!;
        expect(x.getAttribute('role')).toBe('button');
        expect(x.hasAttribute('data-disabled')).toBe(true);
      }
      const ws = rovingItems(footer)[0]!;
      expect(ws.textContent).toBe('w');
      ws.focus();
      fireEvent.keyDown(ws, { key: 'ArrowRight' });
      expect(document.activeElement?.textContent).toBe('PLUGIN_TEXT');
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      fireEvent.keyDown(document.activeElement!, { key: ' ' });
      expect(document.activeElement?.textContent).toBe('PLUGIN_TEXT');
    } finally {
      disposeLeft.dispose();
      disposeRight.dispose();
      useEditorStore.setState({ tabs: [], activeTabId: null });
    }
  });

  it('带修饰键的方向键不处理(留给全局快捷键)', () => {
    const { items } = mount();
    items[0]!.focus();
    fireEvent.keyDown(items[0]!, { key: 'ArrowRight', metaKey: true });
    expect(document.activeElement).toBe(items[0]);
  });

  it('Esc → 焦点还给活动编辑器(workbench.statusBar.clearFocus)', () => {
    const { items, editor } = mount();
    items[1]!.focus();
    fireEvent.keyDown(items[1]!, { key: 'Escape' });
    expect(document.activeElement).toBe(editor);
  });

  it('项增减(如侧栏隐藏 / 重新显示)后仍只有一个停靠点', async () => {
    const { footer } = mount();
    await act(async () => useLayoutUiStore.setState({ sidebarOpen: true }));
    expect(stops(footer).length).toBe(1);
    // 再隐藏:多出「侧栏已隐藏」按钮,仍只有一个停靠点
    await act(async () => useLayoutUiStore.setState({ sidebarOpen: false }));
    expect(itemsOf(footer).length).toBe(3);
    expect(stops(footer).length).toBe(1);
  });

  it('状态栏隐藏、挂载时无安全项 → 之后出现的精简状态栏(受限模式 + agent 授权)同样一个停靠点、方向键可移动', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    act(() => useSettingsValuesStore.getState().setValue(WORKBENCH_STATUS_BAR_VISIBLE.id, false));
    const { container } = render(<StatusBar />);
    expect(container.querySelector('footer')).toBeNull();
    try {
      act(() => {
        useWorkspaceTrustStore.setState({ state: { root: '/w', trusted: false } });
        useAgentAuthStore.setState({ sessionGranted: true });
      });
      const footer = container.querySelector<HTMLElement>('footer[data-statusbar-minimal]')!;
      const items = [...footer.querySelectorAll('button')];
      expect(items.length).toBe(2);
      expect(stops(footer)).toEqual([items[0]]);
      items[0]!.focus();
      fireEvent.keyDown(items[0]!, { key: 'ArrowRight' });
      expect(document.activeElement).toBe(items[1]);
      expect(stops(footer)).toEqual([items[1]]);
    } finally {
      act(() => {
        useWorkspaceTrustStore.setState({ state: { root: '/w', trusted: true } });
        useAgentAuthStore.setState({ sessionGranted: false });
      });
    }
  });
});

describe('活动栏键盘(真实 IconSidebar)', () => {
  it('data-workbench-part=activitybar,纵向 toolbar;一个停靠点,↑ / ↓ 移动并循环,←/→ 不动', () => {
    const { container } = render(<IconSidebar />);
    const bar = container.querySelector<HTMLElement>('[data-workbench-part="activitybar"]')!;
    expect(bar.getAttribute('role')).toBe('toolbar');
    expect(bar.getAttribute('aria-orientation')).toBe('vertical');
    const items = [...bar.querySelectorAll('button')];
    expect(items.length).toBeGreaterThan(2);
    expect(stops(bar)).toEqual([items[0]]);
    items[0]!.focus();
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'ArrowUp' });
    fireEvent.keyDown(items[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items.at(-1));
  });
});

describe('roving 只管区域 DOM 里的按键', () => {
  it('经 portal 冒泡上来的按键(区域里打开的弹窗)不移动焦点', () => {
    function Bar() {
      const ref = useRovingTabStops();
      return (
        <div ref={ref} onKeyDown={(e) => void handleRovingKeyDown(e, 'horizontal')}>
          <button data-x="a">a</button>
          <button data-x="b">b</button>
          {createPortal(<button data-x="dialog">ok</button>, document.body)}
        </div>
      );
    }
    render(<Bar />);
    el('dialog').focus();
    fireEvent.keyDown(el('dialog'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(el('dialog'));
  });
});

describe('没有布局盒的项(窄窗口下容器查询隐藏的状态栏项)不算', () => {
  /** 标了 data-gone 的元素 checkVisibility() 为 false(jsdom 不做布局,按 Chromium 的 display:none 语义模拟)。 */
  function stubVisibility() {
    const proto = HTMLElement.prototype as { checkVisibility?: () => boolean };
    const had = Object.hasOwn(proto, 'checkVisibility');
    const prev = proto.checkVisibility;
    proto.checkVisibility = function (this: HTMLElement) {
      return this.closest('[data-gone]') === null;
    };
    return () => {
      if (had) proto.checkVisibility = prev;
      else delete proto.checkVisibility;
    };
  }
  let restore: (() => void) | null = null;
  let resized: (() => void) | null = null;
  /** 被观察的元素 → 观察它的回调(模拟「某个元素尺寸变了」只通知观察它的 ResizeObserver)。 */
  const observers = new Map<Element, Set<() => void>>();
  const resizeOf = (target: Element) => observers.get(target)?.forEach((cb) => cb());
  beforeEach(() => {
    restore = stubVisibility();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: () => void) {
          resized = cb;
        }
        observe(target: Element) {
          if (!observers.has(target)) observers.set(target, new Set());
          observers.get(target)!.add(this.cb);
        }
        unobserve(target: Element) {
          observers.get(target)?.delete(this.cb);
        }
        disconnect() {
          for (const set of observers.values()) set.delete(this.cb);
        }
      },
    );
  });
  afterEach(() => {
    restore?.();
    restore = null;
    resized = null;
    observers.clear();
  });

  function Bar({ gone }: { gone: string[] }) {
    const ref = useRovingTabStops();
    return (
      <footer ref={ref} data-workbench-part="statusbar" onKeyDown={(e) => void handleRovingKeyDown(e, 'horizontal')}>
        {['a', 'b', 'c', 'd'].map((x) => (
          <button key={x} data-x={x} data-gone={gone.includes(x) ? '' : undefined}>
            {x}
          </button>
        ))}
      </footer>
    );
  }

  it('停靠点落在第一个可见项;→ / End / Home 跳过不可见项', () => {
    render(<Bar gone={['a', 'c']} />);
    const footer = document.querySelector('footer')!;
    expect(stops(footer)).toEqual([el('b')]);
    el('b').focus();
    fireEvent.keyDown(el('b'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(el('d'));
    fireEvent.keyDown(el('d'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(el('b'));
    fireEvent.keyDown(el('b'), { key: 'End' });
    expect(document.activeElement).toBe(el('d'));
    fireEvent.keyDown(el('d'), { key: 'Home' });
    expect(document.activeElement).toBe(el('b'));
  });

  it('区域尺寸变化后停靠点所在项变得不可见 → 停靠点移到第一个可见项(容器查询显隐不改 DOM,靠 ResizeObserver 对账)', () => {
    render(<Bar gone={[]} />);
    const footer = document.querySelector('footer')!;
    expect(stops(footer)).toEqual([el('a')]);
    // 窗口变窄:a 被隐藏(属性不经 React,只模拟布局变化)
    el('a').setAttribute('data-gone', '');
    el('c').setAttribute('data-gone', '');
    expect(resized).not.toBeNull();
    act(() => resized!());
    expect(stops(footer)).toEqual([el('b')]);
    expect(el('a').getAttribute('tabindex')).toBe('-1');
  });

  // 第 313 轮:状态栏组 flex-wrap 把放不下的项整项挤到第二行(组固定高 + overflow-hidden,看不见但仍有布局盒)
  it('换行落到 data-roving-clip 容器外(看不见)的项不算;窗口变宽回到第一行后照常', () => {
    const rects = new Map<string, { top: number; bottom: number; left: number; right: number }>();
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const r = rects.get(this.getAttribute('data-x') ?? '') ?? { top: 0, bottom: 0, left: 0, right: 0 };
      return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r } as DOMRect;
    });
    try {
      function Wrapped() {
        const ref = useRovingTabStops();
        return (
          <footer ref={ref} data-workbench-part="statusbar" onKeyDown={(e) => void handleRovingKeyDown(e, 'horizontal')}>
            <div data-roving-clip="" data-x="group">
              {['a', 'b', 'c', 'd'].map((x) => (
                <button key={x} data-x={x}>
                  {x}
                </button>
              ))}
            </div>
          </footer>
        );
      }
      rects.set('group', { top: 100, bottom: 123, left: 0, right: 200 });
      rects.set('a', { top: 100, bottom: 123, left: 0, right: 50 });
      rects.set('b', { top: 100, bottom: 123, left: 50, right: 100 });
      // c、d 换到第二行(行距 2px):整项在组下缘之外
      rects.set('c', { top: 125, bottom: 148, left: 0, right: 50 });
      rects.set('d', { top: 125, bottom: 148, left: 50, right: 100 });
      render(<Wrapped />);
      const footer = document.querySelector('footer')!;
      expect(rovingItems(footer)).toEqual([el('a'), el('b')]);
      el('b').focus();
      fireEvent.keyDown(el('b'), { key: 'ArrowRight' });
      expect(document.activeElement).toBe(el('a'));
      fireEvent.keyDown(el('a'), { key: 'End' });
      expect(document.activeElement).toBe(el('b'));
      // 窗口变宽:c 回到第一行
      rects.set('c', { top: 100, bottom: 123, left: 100, right: 150 });
      expect(rovingItems(footer)).toEqual([el('a'), el('b'), el('c')]);
    } finally {
      spy.mockRestore();
    }
  });

  // 第 314 轮:焦点所在项被换到看不见的第二行后,方向键 / Home / End 曾因焦点不在可见项里直接不处理,键盘卡在看不见的项上;
  // 项文字变宽把别的项换走只改项尺寸,不触发对账,停靠点留在看不见的项上(F6 落到它)
  describe('换走的项(data-roving-clip 框外)', () => {
    type Rect = { top: number; bottom: number; left: number; right: number };
    const rects = new Map<string, Rect>();
    const row1 = (left: number, right: number): Rect => ({ top: 100, bottom: 123, left, right });
    const row2 = (left: number, right: number): Rect => ({ top: 125, bottom: 148, left, right });
    let spy: { mockRestore: () => void } | null = null;
    beforeEach(() => {
      rects.clear();
      spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const r = rects.get(this.getAttribute('data-x') ?? '') ?? { top: 0, bottom: 0, left: 0, right: 0 };
        return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r } as DOMRect;
      });
    });
    afterEach(() => spy?.mockRestore());

    /** 两个换行组(同状态栏左组 / 右组):g1 = a b,g2 = c d。 */
    function Groups() {
      const ref = useRovingTabStops();
      return (
        <footer ref={ref} data-workbench-part="statusbar" onKeyDown={(e) => void handleRovingKeyDown(e, 'horizontal')}>
          <div data-roving-clip="" data-x="g1">
            <button data-x="a">a</button>
            <button data-x="b">b</button>
          </div>
          <div data-roving-clip="" data-x="g2">
            <button data-x="c">c</button>
            <button data-x="d">d</button>
          </div>
        </footer>
      );
    }

    it('焦点在换走的项上:← / → 到 DOM 顺序上最近的可见项(到头循环),Home / End 到首 / 末可见项;焦点不因换走自动移动', () => {
      rects.set('g1', row1(0, 100));
      rects.set('g2', row1(300, 400));
      rects.set('a', row1(0, 50));
      rects.set('b', row1(50, 100));
      rects.set('c', row1(300, 350));
      rects.set('d', row1(350, 400));
      render(<Groups />);
      el('b').focus();
      el('d').focus();
      // 窗口变窄:b、d 换到各自组的第二行;焦点留在原地
      rects.set('b', row2(0, 50));
      rects.set('d', row2(300, 350));
      act(() => resized!());
      expect(document.activeElement).toBe(el('d'));
      fireEvent.keyDown(el('d'), { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(el('c'));
      el('d').focus();
      fireEvent.keyDown(el('d'), { key: 'ArrowRight' });
      expect(document.activeElement).toBe(el('a'));
      el('b').focus();
      fireEvent.keyDown(el('b'), { key: 'ArrowRight' });
      expect(document.activeElement).toBe(el('c'));
      el('b').focus();
      fireEvent.keyDown(el('b'), { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(el('a'));
      el('d').focus();
      fireEvent.keyDown(el('d'), { key: 'Home' });
      expect(document.activeElement).toBe(el('a'));
      el('b').focus();
      fireEvent.keyDown(el('b'), { key: 'End' });
      expect(document.activeElement).toBe(el('c'));
      const footer = document.querySelector('footer')!;
      expect(stops(footer)).toEqual([el('c')]);
    });

    it('别的项变宽把停靠点所在项换走(只改项尺寸,区域与 DOM 不变)→ 停靠点移到可见项,F6 落在可见项', () => {
      rects.set('g1', row1(0, 100));
      rects.set('g2', row1(300, 400));
      rects.set('a', row1(0, 50));
      rects.set('b', row1(50, 100));
      rects.set('c', row1(300, 350));
      rects.set('d', row1(350, 400));
      render(<Groups />);
      el('d').focus();
      el('d').blur();
      const footer = document.querySelector('footer')!;
      expect(stops(footer)).toEqual([el('d')]);
      // c 的文字变长:c 变宽,d 换到第二行
      rects.set('c', row1(300, 390));
      rects.set('d', row2(300, 350));
      act(() => resizeOf(el('c')));
      expect(stops(footer)).toEqual([el('a')]);
    });

    // 第 315 轮:组外的项(状态栏右侧插件项)变宽把组压窄,组里的项被换走 —— 区域与组内各项尺寸都不变,只有组本身变窄
    it('组被组外原因压窄把停靠点所在项换走(只改组尺寸)→ 停靠点移到可见项', () => {
      rects.set('g1', row1(0, 100));
      rects.set('g2', row1(300, 400));
      rects.set('a', row1(0, 50));
      rects.set('b', row1(50, 100));
      rects.set('c', row1(300, 350));
      rects.set('d', row1(350, 400));
      render(<Groups />);
      el('b').focus();
      el('b').blur();
      const footer = document.querySelector('footer')!;
      expect(stops(footer)).toEqual([el('b')]);
      // g1 被压窄到 60:b 换到第二行(a、b 自身尺寸不变)
      rects.set('g1', row1(0, 60));
      rects.set('b', row2(0, 50));
      act(() => resizeOf(el('g1')));
      expect(stops(footer)).toEqual([el('a')]);
    });
  });

  it('F6 进区域:停靠点聚焦不了(仍是 tabindex=0 的隐藏项)→ 退到第一个能聚焦的项', () => {
    document.body.innerHTML = `
      <div data-workbench-part="dock"><div data-x="content"><textarea data-x="editor"></textarea></div></div>
      <footer data-workbench-part="statusbar"><button tabindex="0" data-x="gone">a</button><button tabindex="-1" data-x="st-b">b</button></footer>`;
    fakeDock(el('content'));
    // Chromium:display:none 的元素 focus() 不生效(jsdom 不做布局,照此模拟)
    el('gone').focus = () => undefined;
    el('editor').focus();
    focusAdjacentPart(1);
    expect(document.activeElement).toBe(el('st-b'));
  });
});

