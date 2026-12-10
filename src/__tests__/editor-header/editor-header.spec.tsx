// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup, act, screen } from '@testing-library/react';
import { EditorHeader } from '../../panels/Editor/EditorHeader';
import { useWorkspaceStore } from '../../stores/workspace.store';
import {
  useEditorStore,
  type EditorTab,
} from '../../stores/editor.store';
import { coApp } from '../../plugins/co-app';
import { EditorActionRegistry } from '../../plugins/registries/EditorActionRegistry';
import { publishEditorGroupNumbers } from '../../panels/Editor/editor-group-number';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { getLocale, notifyLocaleChange, setLocale, t } from '../../i18n';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { WORKBENCH_EDITOR_SHOW_TABS } from '../../plugins/settings/core-setting-specs';
import { makeChildDocument } from '../_helpers/child-document';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import type { DockviewApi } from 'dockview-react';

function tab(over: Partial<EditorTab>): EditorTab {
  return {
    id: '/x.md',
    filePath: '/x.md',
    content: '',
    originalContent: '',
    dirty: false,
    ...over,
  };
}

beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
  // 隔离 editorActions registry
  (coApp as { editorActions: EditorActionRegistry }).editorActions =
    new EditorActionRegistry();
});

afterEach(() => {
  cleanup();
  useWorkspaceStore.setState({ root: null });
});

describe('EditorHeader — tab 数量', () => {
  it('tabs=0 → 不渲染', () => {
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('tabs=1 → 也走 TabNav(VSCode 对齐:单 tab 不撑满整行)', () => {
    const t = tab({ id: '/x.md', filePath: '/x.md' });
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    const tablist = container.querySelector('[role=tablist]');
    expect(tablist).not.toBeNull();
    // 唯一 TabNavItem 按内容宽(tabSizing=fit),不撑满
    expect(tablist?.querySelectorAll('[role=tab]').length).toBe(1);
    expect(container.textContent).toContain('x.md');
    // a11y(A107):tablist 有本地化可访问名(默认 locale=zh → 「编辑器标签」)。
    expect((tablist!.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0);
  });

  // 多个编辑器组(VSCode「…, Editor Group N」):tab 列表名称与编辑区名称、dock 标题同一来源的组号;单组不带。
  it('多个编辑器组 → tablist 名称带组号;回到单组不带(三语)', () => {
    const t = tab({ id: '/x.md', filePath: '/x.md' });
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const original = getLocale();
    try {
      act(() => {
        setLocale('zh');
        notifyLocaleChange();
        publishEditorGroupNumbers(new Map([['editor', 2], ['editor:2', 1]]));
      });
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      const label = () => container.querySelector('[role=tablist]')!.getAttribute('aria-label');
      expect(label()).toBe('编辑器标签，编辑器组 2');
      act(() => {
        setLocale('en');
        notifyLocaleChange();
      });
      expect(label()).toBe('Editor tabs, Editor Group 2');
      act(() => {
        setLocale('ko');
        notifyLocaleChange();
      });
      expect(label()).toBe('편집기 탭, 편집기 그룹 2');
      act(() => publishEditorGroupNumbers(new Map()));
      expect(label()).toBe('편집기 탭');
    } finally {
      act(() => {
        publishEditorGroupNumbers(new Map());
        setLocale(original);
        notifyLocaleChange();
      });
    }
  });

  it('tabs=2 → TabNav 列出每个 basename', () => {
    const a = tab({ id: '/a.md', filePath: '/a.md' });
    const b = tab({ id: '/b.md', filePath: '/b.md' });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    expect(container.querySelector('[role=tablist]')).not.toBeNull();
    expect(container.textContent).toContain('a.md');
    expect(container.textContent).toContain('b.md');
  });
});

describe('EditorHeader — 同名文件 tab 区分', () => {
  it('同名文件在文件名后用弱化色显示最短区分父路径;不重名的不显示', () => {
    const a = tab({ id: '/w/a/index.ts', filePath: '/w/a/index.ts' });
    const b = tab({ id: '/w/b/index.ts', filePath: '/w/b/index.ts' });
    const c = tab({ id: '/w/c.ts', filePath: '/w/c.ts' });
    useEditorStore.setState({ tabs: [a, b, c], activeTabId: a.id });
    useWorkspaceStore.setState({ root: '/w' });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const tabs = Array.from(container.querySelectorAll('[role=tab]'));
    // tab 元素内含关闭按钮(✕):比较标题区文本
    expect(tabs.map((t) => t.querySelector('.wm-tab-nav-item__label')!.textContent)).toEqual(['index.tsa', 'index.tsb', 'c.ts']);
    const desc = tabs[0]!.querySelector('[data-testid="tab-description"]')!;
    expect(desc.textContent).toBe('a');
    expect(desc.className).toContain('text-fg-dim');
    expect(tabs[2]!.querySelector('[data-testid="tab-description"]')).toBeNull();
  });

  it('读屏名称:文件名与区分描述 / 「已删除」以空格分隔,不粘成一词(常驻 tab 同预览 / 固定 tab)', () => {
    const a = tab({ id: '/w/a/index.ts', filePath: '/w/a/index.ts' });
    const b = tab({ id: '/w/b/index.ts', filePath: '/w/b/index.ts', orphaned: true });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    useWorkspaceStore.setState({ root: '/w' });
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    const deleted = t('panels.editor.tab_deleted');
    // getByRole 的 name 按 accname 计算整名精确匹配
    expect(screen.getByRole('tab', { name: 'index.ts a' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: `index.ts ${deleted} b` }).getAttribute('aria-selected')).toBe('false');
  });
});

describe('EditorHeader — tab 栏溢出', () => {
  it('tab 栏可横向滚动,两侧有 token 色渐隐遮罩(溢出提示)', () => {
    const a = tab({ id: '/a.md', filePath: '/a.md' });
    useEditorStore.setState({ tabs: [a], activeTabId: a.id });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
    expect(nav.className).toContain('overflow-x-auto');
    const fades = container.querySelectorAll('[data-testid^="tab-overflow-fade-"]');
    expect(fades).toHaveLength(2);
    for (const f of fades) {
      expect(f.getAttribute('aria-hidden')).toBe('true');
      expect(f.className).toMatch(/from-canvas/);
    }
  });

  it('只在对应方向确有被遮住的内容时显示渐隐(scrollLeft / scrollWidth 驱动)', () => {
    const a = tab({ id: '/a.md', filePath: '/a.md' });
    useEditorStore.setState({ tabs: [a], activeTabId: a.id });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
    const left = container.querySelector('[data-testid="tab-overflow-fade-start"]') as HTMLElement;
    const right = container.querySelector('[data-testid="tab-overflow-fade-end"]') as HTMLElement;
    // 不溢出:两侧都隐藏
    expect(left.className).toContain('opacity-0');
    expect(right.className).toContain('opacity-0');
    Object.defineProperty(nav, 'scrollWidth', { configurable: true, value: 1000 });
    Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 });
    nav.scrollLeft = 0;
    act(() => {
      nav.dispatchEvent(new Event('scroll'));
    });
    expect(left.className).toContain('opacity-0');
    expect(right.className).not.toContain('opacity-0');
    nav.scrollLeft = 700;
    act(() => {
      nav.dispatchEvent(new Event('scroll'));
    });
    expect(left.className).not.toContain('opacity-0');
    expect(right.className).toContain('opacity-0');
  });

  // 直接按 tab 与 tab 栏的可视矩形算 scrollLeft(不用 scrollIntoView:它会连带滚动 dock 等外层容器,
  // 且只在激活变化时跑 —— 窗口 / 面板变窄后当前 tab 被挤出可见区不会再校正)。
  function rect(left: number, width: number): DOMRect {
    return { left, right: left + width, width, top: 0, bottom: 28, height: 28, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
  }
  /** 模拟布局:tab 栏可视宽 listWidth;第 i 个 tab 宽 100、内容坐标 i*100(随 scrollLeft 平移)。 */
  function layout(container: HTMLElement, listWidth: { current: number }) {
    const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
    const items = container.querySelectorAll<HTMLElement>('.wm-tab-nav-item');
    nav.getBoundingClientRect = () => rect(0, listWidth.current);
    Object.defineProperty(nav, 'clientWidth', { configurable: true, get: () => listWidth.current });
    Object.defineProperty(nav, 'scrollWidth', { configurable: true, get: () => Math.max(listWidth.current, items.length * 100) });
    items.forEach((el, i) => {
      el.getBoundingClientRect = () => rect(i * 100 - nav.scrollLeft, 100);
    });
    return nav;
  }

  it('激活 tab 在可视区右侧外 → tab 栏滚动到该 tab 右缘贴齐可视区右缘(末 tab 滚到底)', () => {
    const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
    useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const nav = layout(container, { current: 300 });
    act(() => useEditorStore.setState({ activeTabId: tabs[19]!.id }));
    // 第 20 个 tab 内容坐标 [1900, 2000],可视宽 300 → scrollLeft = 1700(最大滚动量,让出的遮罩宽度被夹掉)
    expect(nav.scrollLeft).toBe(1700);
    // 回到第 1 个(在左侧外)→ 左缘贴齐
    act(() => useEditorStore.setState({ activeTabId: tabs[0]!.id }));
    expect(nav.scrollLeft).toBe(0);
  });

  it('滚入时两侧各让出渐隐遮罩宽度(24px):关闭按钮不被遮罩盖住', () => {
    const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
    useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const nav = layout(container, { current: 300 });
    // 第 6 个 tab [500, 600] 在右侧外 → 右缘停在可视区右缘内 24px:scrollLeft = 600 - 300 + 24
    act(() => useEditorStore.setState({ activeTabId: tabs[5]!.id }));
    expect(nav.scrollLeft).toBe(324);
    // 只差一点被右遮罩盖住(右缘在 [276, 300] 内)也滚:第 3 个 tab [200, 300],scrollLeft 0 → 24
    nav.scrollLeft = 0;
    act(() => useEditorStore.setState({ activeTabId: tabs[2]!.id }));
    expect(nav.scrollLeft).toBe(24);
    // 第 2 个 tab [100, 200] 在左遮罩下(scrollLeft 90 → 屏幕 [10, 110])→ 左缘停在可视区左缘内 24px:scrollLeft = 100 - 24
    nav.scrollLeft = 90;
    act(() => useEditorStore.setState({ activeTabId: tabs[1]!.id }));
    expect(nav.scrollLeft).toBe(76);
  });

  it('激活 tab 已在可视区内(不在遮罩下)→ 不滚动', () => {
    const tabs = Array.from({ length: 5 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
    useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id });
    const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
    const nav = layout(container, { current: 300 });
    nav.scrollLeft = 50;
    act(() => useEditorStore.setState({ activeTabId: tabs[2]!.id }));
    expect(nav.scrollLeft).toBe(50);
  });

  it('tab 栏变窄(窗口 / 面板缩小)把激活 tab 挤出可视区 → 重新滚入', () => {
    const observers: Array<() => void> = [];
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs, activeTabId: tabs[5]!.id });
      const width = { current: 2400 };
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      const nav = layout(container, width);
      expect(nav.scrollLeft).toBe(0);
      width.current = 300;
      act(() => observers.forEach((cb) => cb()));
      // 第 6 个 tab [500, 600],可视宽 300,让出右遮罩 24 → scrollLeft = 324
      expect(nav.scrollLeft).toBe(324);
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });

  /**
   * 模拟 RO:只回调确实观察了尺寸变化元素的观察者(同浏览器);restore 还原 ResizeObserver。
   * win:装在哪个窗口(默认主窗;popout 子窗传子窗的 window)。
   */
  function installTargetedResizeObserver(win: { ResizeObserver: typeof ResizeObserver } = globalThis) {
    const observers: Array<{ cb: () => void; targets: Set<Element> }> = [];
    const OriginalRO = win.ResizeObserver;
    win.ResizeObserver = class {
      private entry: { cb: () => void; targets: Set<Element> };
      constructor(cb: () => void) {
        this.entry = { cb, targets: new Set() };
        observers.push(this.entry);
      }
      observe(el: Element) {
        this.entry.targets.add(el);
      }
      unobserve(el: Element) {
        this.entry.targets.delete(el);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    } as unknown as typeof ResizeObserver;
    return {
      observers,
      resize: (els: readonly Element[]) =>
        act(() => {
          for (const o of observers) if (els.some((el) => o.targets.has(el))) o.cb();
        }),
      restore: () => {
        win.ResizeObserver = OriginalRO;
      },
    };
  }

  // popout:组弹出到子窗只移动 DOM,不重挂组件。主窗的 ResizeObserver 观察子窗里的元素要等主窗下一次渲染才派发(主窗空闲
  // 时 tab 变宽不滚入、渐隐不更新)→ 面板所在窗口(hostWindow)变化后按子窗的 ResizeObserver 重建观察。
  it('编辑器组移到 popout 子窗后:用子窗的 ResizeObserver 观察,tab 变宽仍滚入、渐隐随之更新', () => {
    const child = makeChildDocument();
    const main = installTargetedResizeObserver();
    const sub = installTargetedResizeObserver(child.win as unknown as { ResizeObserver: typeof ResizeObserver });
    try {
      const tabs = Array.from({ length: 10 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs, activeTabId: tabs[9]!.id });
      const { container, rerender } = render(<EditorHeader onCloseRequest={vi.fn()} hostWindow={window} />);
      const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
      const items = [...container.querySelectorAll<HTMLElement>('.wm-tab-nav-item')];
      const tabWidth = { current: 100 };
      nav.getBoundingClientRect = () => rect(0, 300);
      items.forEach((el, i) => {
        el.getBoundingClientRect = () => rect(i * tabWidth.current - nav.scrollLeft, tabWidth.current);
      });
      Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 });
      Object.defineProperty(nav, 'scrollWidth', { configurable: true, get: () => items.length * tabWidth.current });
      act(() => useEditorStore.setState({ activeTabId: tabs[8]!.id }));
      act(() => useEditorStore.setState({ activeTabId: tabs[9]!.id }));
      expect(nav.scrollLeft).toBe(700);
      // 弹出:DOM 移进子窗文档,随后面板所在窗口变为子窗
      child.host.appendChild(container);
      rerender(<EditorHeader onCloseRequest={vi.fn()} hostWindow={child.win} />);
      expect(sub.observers.length).toBeGreaterThan(0);
      // 子窗里 tab 变宽(主窗的观察者不派发):激活 tab 仍滚入
      tabWidth.current = 112;
      sub.resize(items);
      expect(nav.scrollLeft).toBe(820);
      // 滚到最左:子窗 tab 栏的滚动更新右渐隐
      nav.scrollLeft = 0;
      act(() => nav.dispatchEvent(new (child.win as unknown as typeof globalThis).Event('scroll')));
      const right = container.querySelector('[data-testid="tab-overflow-fade-end"]') as HTMLElement;
      expect(right.className).not.toContain('opacity-0');
    } finally {
      main.restore();
      sub.restore();
      cleanup();
      child.dispose();
    }
  });

  // tab 宽度在提交之外变化(git 装饰字母出现、语言切换)时 tab 栏自身尺寸不变、只有内容宽变:只观察 tab 栏的
  // ResizeObserver 不会回调。
  it('tab 栏尺寸不变、tab 变宽把激活 tab 挤出可视区 → 重新滚入', () => {
    const { observers, restore } = installTargetedResizeObserver();
    try {
      const tabs = Array.from({ length: 10 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs, activeTabId: tabs[9]!.id });
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
      const items = [...container.querySelectorAll<HTMLElement>('.wm-tab-nav-item')];
      const tabWidth = { current: 100 };
      nav.getBoundingClientRect = () => rect(0, 300);
      items.forEach((el, i) => {
        el.getBoundingClientRect = () => rect(i * tabWidth.current - nav.scrollLeft, tabWidth.current);
      });
      Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 });
      Object.defineProperty(nav, 'scrollWidth', { configurable: true, get: () => items.length * tabWidth.current });
      // 激活最后一个 tab [900, 1000],可视宽 300 → scrollLeft = 700,已滚到底:右侧无渐隐
      act(() => useEditorStore.setState({ activeTabId: tabs[8]!.id }));
      act(() => useEditorStore.setState({ activeTabId: tabs[9]!.id }));
      act(() => nav.dispatchEvent(new Event('scroll')));
      expect(nav.scrollLeft).toBe(700);
      const right = container.querySelector('[data-testid="tab-overflow-fade-end"]') as HTMLElement;
      expect(right.className).toContain('opacity-0');
      // 每个 tab 变宽 12px(tab 栏自身不变):激活 tab 移到 [1008, 1120] → 右缘贴齐 → scrollLeft = 820
      tabWidth.current = 112;
      act(() => {
        for (const o of observers) if (items.some((el) => o.targets.has(el))) o.cb();
      });
      expect(nav.scrollLeft).toBe(820);
    } finally {
      restore();
    }
  });

  it('tab 栏尺寸不变、tab 变宽开始溢出 → 右渐隐显示;tab 增删后新 tab 也被观察', () => {
    const { resize, restore } = installTargetedResizeObserver();
    try {
      const tabs = Array.from({ length: 4 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs: tabs.slice(0, 3), activeTabId: tabs[0]!.id });
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
      const right = container.querySelector('[data-testid="tab-overflow-fade-end"]') as HTMLElement;
      const contentWidth = { current: 300 };
      Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 });
      Object.defineProperty(nav, 'scrollWidth', { configurable: true, get: () => contentWidth.current });
      const resizeTab = (el: Element) => resize([el]);
      // 3 个 tab 恰好占满:不溢出
      resizeTab(container.querySelectorAll('.wm-tab-nav-item')[2]!);
      expect(right.className).toContain('opacity-0');
      // 第 3 个 tab 出现 git 字母变宽 12px → 内容宽 312 > 300 → 右侧有遮挡
      contentWidth.current = 312;
      resizeTab(container.querySelectorAll('.wm-tab-nav-item')[2]!);
      expect(right.className).not.toContain('opacity-0');
      // 新开第 4 个 tab 后再变窄回不溢出:新 tab 的尺寸变化同样被观察
      act(() => useEditorStore.setState((s) => ({ tabs, chromeVersion: s.chromeVersion + 1 })));
      contentWidth.current = 300;
      resizeTab(container.querySelectorAll('.wm-tab-nav-item')[3]!);
      expect(right.className).toContain('opacity-0');
    } finally {
      restore();
    }
  });

  // 标签栏隐藏(workbench.editor.showTabs = none)再显示:tab 栏是新挂的 DOM,而 tab 列表与激活 tab 都没变 —— 滚入与渐隐
  // 要绑到新挂的 tab 栏(此前仍绑着已卸下的旧 tab 栏,直到 tab 列表下次变化)。几何按原型模拟,新挂的元素同样生效。
  it('标签栏隐藏再显示后:激活 tab 滚入;tab 栏滚动与 tab 宽度变化仍更新渐隐、仍滚入', () => {
    const { resize, restore } = installTargetedResizeObserver();
    const proto = HTMLElement.prototype;
    const originalRect = proto.getBoundingClientRect;
    const tabWidth = { current: 100 };
    const itemsOf = (nav: Element) => [...nav.querySelectorAll('.wm-tab-nav-item')];
    proto.getBoundingClientRect = function (this: HTMLElement) {
      if (this.classList.contains('wm-tab-nav')) return rect(0, 300);
      const nav = this.closest<HTMLElement>('.wm-tab-nav');
      if (nav && this.classList.contains('wm-tab-nav-item')) {
        return rect(itemsOf(nav).indexOf(this) * tabWidth.current - nav.scrollLeft, tabWidth.current);
      }
      return originalRect.call(this);
    };
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('wm-tab-nav') ? 300 : 0;
      },
    });
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('wm-tab-nav') ? itemsOf(this).length * tabWidth.current : 0;
      },
    });
    const setShowTabs = (v: string) => act(() => useSettingsValuesStore.getState().setValue(WORKBENCH_EDITOR_SHOW_TABS.id, v));
    try {
      const tabs = Array.from({ length: 10 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id });
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      setShowTabs('none');
      expect(container.querySelector('.wm-tab-nav')).toBeNull();
      // 隐藏期间切到最后一个 tab(⌃Tab / 快速打开)
      act(() => useEditorStore.setState({ activeTabId: tabs[9]!.id }));
      setShowTabs('multiple');
      const nav = container.querySelector('.wm-tab-nav') as HTMLElement;
      const fade = (side: 'start' | 'end') =>
        !(container.querySelector(`[data-testid="tab-overflow-fade-${side}"]`) as HTMLElement).className.includes('opacity-0');
      // 激活 tab [900, 1000],可视宽 300 → scrollLeft = 700,已滚到底:左渐隐显示、右不显示
      expect(nav.scrollLeft).toBe(700);
      expect([fade('start'), fade('end')]).toEqual([true, false]);
      // 滚回开头:渐隐跟随新 tab 栏的滚动
      nav.scrollLeft = 0;
      act(() => nav.dispatchEvent(new Event('scroll')));
      expect([fade('start'), fade('end')]).toEqual([false, true]);
      // tab 变窄到恰好放下(tab 栏尺寸不变):不再溢出,右渐隐隐藏
      tabWidth.current = 30;
      resize(itemsOf(nav));
      expect([fade('start'), fade('end')]).toEqual([false, false]);
      // tab 变宽把激活 tab 挤出可视区:激活 tab [1008, 1120] → 右缘贴齐 → scrollLeft = 820
      tabWidth.current = 112;
      resize(itemsOf(nav));
      expect(nav.scrollLeft).toBe(820);
    } finally {
      restore();
      proto.getBoundingClientRect = originalRect;
      delete (proto as { clientWidth?: number }).clientWidth;
      delete (proto as { scrollWidth?: number }).scrollWidth;
      act(() => useSettingsValuesStore.getState().reset(WORKBENCH_EDITOR_SHOW_TABS.id));
    }
  });

  // VSCode multiEditorTabsControl:点 tab 的 × / 中键关闭前 blockRevealActiveTabOnce(连续点关时不每关一个就跳回活动 tab);
  // updateEditorDirty 只重绘、不 layout(脏标记翻转不滚入)。右键「关闭」/ ⌘W 不阻止,照常滚入。
  describe('点 × / 中键关闭、脏标记翻转不把 tab 栏滚回活动 tab', () => {
    /** 20 个 tab,激活第 1 个;用户把 tab 栏滚到 1000(激活 tab 在左侧外)。onCloseRequest 从 store 移除被关的 tab。 */
    function setup() {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id });
      const onCloseRequest = vi.fn((closed: { id: string }) =>
        useEditorStore.setState((s) => ({
          tabs: s.tabs.filter((x) => x.id !== closed.id),
          chromeVersion: s.chromeVersion + 1,
        })),
      );
      const { container } = render(<EditorHeader onCloseRequest={onCloseRequest} />);
      const nav = layout(container, { current: 300 });
      nav.scrollLeft = 1000;
      const itemOf = (id: string) =>
        [...container.querySelectorAll<HTMLElement>('.wm-tab-nav-item')].find((el) => el.getAttribute('title') === id)!;
      return { tabs, nav, itemOf, onCloseRequest };
    }

    it('点非活动 tab 的 × 关闭 → scrollLeft 不变', () => {
      const { nav, itemOf, onCloseRequest } = setup();
      fireEvent.click(itemOf('/f12.ts').querySelector('.wm-tab-nav-item__close')!);
      expect(onCloseRequest).toHaveBeenCalledTimes(1);
      expect(nav.scrollLeft).toBe(1000);
    });

    // 浏览器 ResizeObserver 开始观察时总会先回调一次:tab 增删后重建观察集合的这次回调不是尺寸变化(VSCode 只在
    // tab 栏可视宽 / 内容宽变了或强制时滚入),不能借它把 tab 栏滚回去。
    it('× 关闭后 ResizeObserver 的初次回调(尺寸未变)也不滚动;tab 栏真变窄才滚入', () => {
      const { observers, restore } = installTargetedResizeObserver();
      try {
        const { nav, itemOf } = setup();
        fireEvent.click(itemOf('/f12.ts').querySelector('.wm-tab-nav-item__close')!);
        act(() => observers.forEach((o) => o.cb()));
        expect(nav.scrollLeft).toBe(1000);
        Object.defineProperty(nav, 'clientWidth', { configurable: true, get: () => 250 });
        act(() => observers.forEach((o) => o.cb()));
        expect(nav.scrollLeft).toBe(0);
      } finally {
        restore();
      }
    });

    it('中键关闭非活动 tab → scrollLeft 不变', () => {
      const { nav, itemOf, onCloseRequest } = setup();
      fireEvent(itemOf('/f12.ts'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
      expect(onCloseRequest).toHaveBeenCalledTimes(1);
      expect(nav.scrollLeft).toBe(1000);
    });

    it('只阻止一次:× 关闭后再切换活动 tab 照常滚入', () => {
      const { tabs, nav, itemOf } = setup();
      fireEvent.click(itemOf('/f12.ts').querySelector('.wm-tab-nav-item__close')!);
      expect(nav.scrollLeft).toBe(1000);
      act(() => useEditorStore.setState({ activeTabId: tabs[1]!.id }));
      // 第 2 个 tab [100, 200] 在左侧外 → 左缘停在可视区左缘内 24px
      expect(nav.scrollLeft).toBe(76);
    });

    it('活动 tab 变脏 → scrollLeft 不变', () => {
      const { tabs, nav } = setup();
      act(() =>
        useEditorStore.setState((s) => ({
          tabs: s.tabs.map((x) => (x.id === tabs[0]!.id ? { ...x, dirty: true } : x)),
          chromeVersion: s.chromeVersion + 1,
        })),
      );
      expect(nav.scrollLeft).toBe(1000);
    });

    it('非指针关闭(⌘W / 右键「关闭」等经 store 关掉 tab)仍把新的活动 tab 滚入', () => {
      const { tabs, nav } = setup();
      act(() =>
        useEditorStore.setState((s) => ({
          tabs: s.tabs.filter((x) => x.id !== tabs[0]!.id),
          activeTabId: tabs[1]!.id,
          chromeVersion: s.chromeVersion + 1,
        })),
      );
      // 第 2 个 tab 仍按原 DOM 坐标 [100, 200](layout 模拟按初次渲染的元素序号)→ 滚入
      expect(nav.scrollLeft).toBe(76);
    });
  });

  // VSCode multiEditorTabsControl:固定 / 取消固定(doHandleStickyEditorChange)、打开编辑器(handleOpenedEditors,含再次打开
  // 已活动的编辑器)、组激活 / 失活(setActive)都 layout(..., { forceRevealActiveTab: true })—— tab 顺序不变也把活动 tab 滚入。
  describe('固定 / 取消固定、再次打开活动文件、组激活时把活动 tab 滚入', () => {
    /** 20 个 tab(单组 'editor'),激活第 1 个;用户把 tab 栏滚到 1000(激活 tab 在左侧外)。 */
    function setup(ext = 'ts') {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.${ext}`, filePath: `/f${i}.${ext}` }));
      useEditorStore.setState({
        tabs,
        activeTabId: tabs[0]!.id,
        groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
        activeGroupId: 'editor',
        stickyTabs: new Map(),
        previewTabs: new Map(),
        svgTextTabs: new Map(),
      });
      const { container } = render(<EditorHeader onCloseRequest={vi.fn()} />);
      const nav = layout(container, { current: 300 });
      nav.scrollLeft = 1000;
      return { tabs, nav };
    }

    it('固定 / 取消固定已在最左的活动 tab(顺序不变)→ 滚入', () => {
      const { tabs, nav } = setup();
      act(() => useEditorStore.getState().pinEditor(tabs[0]!.id));
      expect(nav.scrollLeft).toBe(0);
      nav.scrollLeft = 1000;
      act(() => useEditorStore.getState().unpinEditor(tabs[0]!.id));
      expect(nav.scrollLeft).toBe(0);
    });

    it('svg「以文本重新打开」/ 回到预览(tab 不变)→ 滚入', () => {
      const { tabs, nav } = setup('svg');
      act(() => useEditorStore.getState().setSvgAsText(tabs[0]!.id, true, 'editor'));
      expect(nav.scrollLeft).toBe(0);
      nav.scrollLeft = 1000;
      act(() => useEditorStore.getState().setSvgAsText(tabs[0]!.id, false, 'editor'));
      expect(nav.scrollLeft).toBe(0);
    });

    it('再次打开已活动的文件(资源管理器 / Quick Open)→ 滚入;会话恢复式打开(requestFocus:false)不滚', () => {
      const { tabs, nav } = setup();
      act(() => useEditorStore.getState().openTab(tabs[0]!, { requestFocus: false }));
      expect(nav.scrollLeft).toBe(1000);
      act(() => useEditorStore.getState().openTab(tabs[0]!));
      expect(nav.scrollLeft).toBe(0);
    });

    it('点另一组激活它 → 该组的活动 tab 滚入', () => {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({
        tabs,
        activeTabId: tabs[0]!.id,
        groups: [
          { id: 'editor', tabIds: [tabs[0]!.id], activeTabId: tabs[0]!.id },
          { id: 'editor:2', tabIds: tabs.map((x) => x.id), activeTabId: tabs[0]!.id },
        ],
        activeGroupId: 'editor',
        stickyTabs: new Map(),
        previewTabs: new Map(),
      });
      const { container } = render(
        <EditorGroupIdContext.Provider value="editor:2">
          <EditorHeader onCloseRequest={vi.fn()} />
        </EditorGroupIdContext.Provider>,
      );
      try {
        const nav = layout(container, { current: 300 });
        nav.scrollLeft = 1000;
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(0);
      } finally {
        cleanup();
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });

    /** 两组:组 2 渲染 20 个 tab(活动 tab = 第 20 个,在 tab 栏可视区右侧外),全局活动组 = 组 1。 */
    function setupInactiveGroup() {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({
        tabs,
        activeTabId: tabs[0]!.id,
        groups: [
          { id: 'editor', tabIds: [tabs[0]!.id], activeTabId: tabs[0]!.id },
          { id: 'editor:2', tabIds: tabs.map((x) => x.id), activeTabId: tabs[19]!.id },
        ],
        activeGroupId: 'editor',
        stickyTabs: new Map(),
        previewTabs: new Map(),
      });
      const { container } = render(
        <EditorGroupIdContext.Provider value="editor:2">
          <EditorHeader onCloseRequest={vi.fn()} />
        </EditorGroupIdContext.Provider>,
      );
      const nav = layout(container, { current: 300 });
      nav.scrollLeft = 0;
      const tabEls = container.querySelectorAll<HTMLElement>('[role=tab]');
      return { tabs, nav, tabEls };
    }

    // VSCode:tab mousedown 直接打开该编辑器(被点的 tab 本就可见,不滚);标题区焦点不激活组。这里 tab 按下时焦点进组
    // 激活它 —— 这次激活不能把旧的活动 tab 滚入,否则 tab 栏在指针下滚走,click 落到别处、被点的 tab 选不中。
    it('非活动组:在可见 tab 上按下指针引起的组激活不滚入;选中被点的 tab 后照常(它已可见,不动)', () => {
      const { tabs, nav, tabEls } = setupInactiveGroup();
      try {
        fireEvent.pointerDown(tabEls[1]!);
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(0);
        fireEvent.pointerUp(tabEls[1]!);
        fireEvent.click(tabEls[1]!);
        expect(useEditorStore.getState().activeTabId).toBe(tabs[1]!.id);
        expect(nav.scrollLeft).toBe(0);
      } finally {
        cleanup();
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });

    it('非活动组:tab 上按下后取消(未激活组)→ 之后别的方式激活组照常滚入', () => {
      const { nav, tabEls } = setupInactiveGroup();
      try {
        fireEvent.pointerDown(tabEls[1]!);
        fireEvent.pointerCancel(tabEls[1]!);
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(1700);
      } finally {
        cleanup();
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });

    // 触摸点按:兼容 mousedown(焦点进组激活它)与 click 排在 pointerup 之后 —— 跳过要撑到 click,否则激活照样把旧活动 tab 滚入。
    // VSCode:tab 的 TouchEventType.Tap 直接 openEditor(被点的 tab 可见,不滚)。
    it('非活动组:触摸点按可见 tab(激活在 pointerup 之后)→ 激活不滚入;选中被点的 tab;之后切到屏外 tab 照常滚入', () => {
      const { tabs, nav, tabEls } = setupInactiveGroup();
      try {
        fireEvent.pointerDown(tabEls[1]!, { pointerType: 'touch' });
        fireEvent.pointerUp(tabEls[1]!, { pointerType: 'touch' });
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(0);
        fireEvent.click(tabEls[1]!);
        expect(useEditorStore.getState().activeTabId).toBe(tabs[1]!.id);
        expect(nav.scrollLeft).toBe(0);
        act(() => useEditorStore.getState().switchTab(tabs[19]!.id, { groupId: 'editor:2' }));
        expect(nav.scrollLeft).toBe(1700);
      } finally {
        cleanup();
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });

    it('非活动组:触摸按下后横滑(pointercancel)/ 松开后没有 click(兜底超时)→ 跳过不残留,之后激活组照常滚入', () => {
      vi.useFakeTimers();
      const { nav, tabEls } = setupInactiveGroup();
      try {
        fireEvent.pointerDown(tabEls[1]!, { pointerType: 'touch' });
        fireEvent.pointerCancel(tabEls[1]!, { pointerType: 'touch' });
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(1700);
        act(() => useEditorStore.getState().setActiveGroup('editor'));
        nav.scrollLeft = 0;
        fireEvent.pointerDown(tabEls[1]!, { pointerType: 'touch' });
        fireEvent.pointerUp(tabEls[1]!, { pointerType: 'touch' });
        act(() => vi.advanceTimersByTime(1000));
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(1700);
      } finally {
        vi.useRealTimers();
        cleanup();
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });

    // VSCode:主窗与辅助窗口的 EditorPart 各自 _activeGroup;子窗的组获焦不让主窗唯一的组 setActive,主窗 tab 栏不滚。
    it('有 popout 子窗:全局活动组在主窗组与子窗组间切换 → 主窗组(本窗口一直是活动组)tab 栏不动;打开落在主窗组时滚入', () => {
      const tabs = Array.from({ length: 20 }, (_, i) => tab({ id: `/f${i}.ts`, filePath: `/f${i}.ts` }));
      useEditorStore.setState({
        tabs,
        activeTabId: tabs[0]!.id,
        groups: [
          { id: 'editor', tabIds: tabs.map((x) => x.id), activeTabId: tabs[0]!.id },
          { id: 'editor:2', tabIds: [tabs[0]!.id], activeTabId: tabs[0]!.id },
        ],
        activeGroupId: 'editor',
        stickyTabs: new Map(),
        previewTabs: new Map(),
      });
      // 最小 dock:组 1 在主窗(grid),组 2 在 popout 子窗
      const none = () => ({ dispose: () => {} });
      const dockGroup = (id: string, type: string) => ({ id: `g-${id}`, api: { location: { type }, onDidLocationChange: none } });
      const panels = [
        { id: 'editor', group: dockGroup('editor', 'grid') },
        { id: 'editor:2', group: dockGroup('editor:2', 'popout') },
      ];
      setDockApi({
        panels,
        groups: panels.map((p) => p.group),
        getPanel: (id: string) => panels.find((p) => p.id === id),
        onDidAddPanel: none,
        onDidRemovePanel: none,
        onDidMovePanel: none,
        onDidAddGroup: none,
        onDidRemoveGroup: none,
        onDidLayoutFromJSON: none,
      } as unknown as DockviewApi);
      const { container } = render(
        <EditorGroupIdContext.Provider value="editor">
          <EditorHeader onCloseRequest={vi.fn()} />
        </EditorGroupIdContext.Provider>,
      );
      try {
        const nav = layout(container, { current: 300 });
        nav.scrollLeft = 1000;
        act(() => useEditorStore.getState().setActiveGroup('editor:2'));
        expect(nav.scrollLeft).toBe(1000);
        // 子窗组里打开文件:打开不落在主窗组
        act(() => useEditorStore.getState().openTab(tabs[0]!, { groupId: 'editor:2' }));
        expect(nav.scrollLeft).toBe(1000);
        act(() => useEditorStore.getState().setActiveGroup('editor'));
        expect(nav.scrollLeft).toBe(1000);
        // 再次打开主窗组已活动的文件 → 滚入(VSCode handleOpenedEditors)
        act(() => useEditorStore.getState().openTab(tabs[0]!, { groupId: 'editor' }));
        expect(nav.scrollLeft).toBe(0);
      } finally {
        cleanup();
        setDockApi(null);
        useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
      }
    });
  });
});

describe('EditorHeader — 与 VSCode 对齐:无保存按钮 + 不再持有 mode 切换', () => {
  // dirty 真假都不显示文字「保存」按钮 — dirty 由文件名旁的 ● 指示,
  // 保存走 ⌘S(EditorPanel keydown 已挂)。
  for (const dirty of [true, false]) {
    it(`dirty=${dirty} → 不显「保存」按钮`, () => {
      const t = tab({ dirty });
      useEditorStore.setState({ tabs: [t], activeTabId: t.id });
      const { container } = render(
        <EditorHeader
          onCloseRequest={vi.fn()}
        />,
      );
      expect(
        Array.from(
          container.querySelectorAll<HTMLButtonElement>('button'),
        ).some((b) => b.textContent === '保存'),
      ).toBe(false);
    });
  }

  // mode SegmentedControl(Edit/Source/Preview)已搬到 EditorPanel 中的
  // 模式切换行(EditorPanel 内、tab 行下方的 SegmentedControl) — EditorHeader 不再渲染它。
  it('EditorHeader 内不再渲染 Edit/Source/Preview 切换', () => {
    const t = tab({ dirty: true });
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    const labels = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).map((b) => b.textContent);
    expect(labels).not.toContain('Edit');
    expect(labels).not.toContain('Source');
    expect(labels).not.toContain('Preview');
  });
});

describe('EditorHeader — 单 tab close', () => {
  it('TabNavItem 自带的 close 调 onCloseRequest(tab)', () => {
    const t = tab({ id: '/x.md', filePath: '/x.md' });
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const onCloseRequest = vi.fn();
    const { container } = render(
      <EditorHeader
        onCloseRequest={onCloseRequest}
      />,
    );
    // a11y(A106):close 按钮 aria-label 经 closeLabel 本地化(默认 locale=zh → 「关闭 x.md」,
    // title=basename);用子串匹配定位,locale-健壮。
    const closeBtn = Array.from(
      container.querySelectorAll<HTMLElement>('[role=button][aria-label]'),
    ).find((b) => (b.getAttribute('aria-label') ?? '').includes('x.md'))!;
    expect(closeBtn).not.toBeNull();
    fireEvent.click(closeBtn);
    expect(onCloseRequest).toHaveBeenCalledWith(
      {
        id: '/x.md',
        filePath: '/x.md',
        dirty: false,
      },
      'pointer',
    );
  });
});

describe('EditorHeader — 插件 editor action', () => {
  it('注册带 icon 的 action → 渲染 IconButton + 点击调 fn', () => {
    const t = tab({});
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const fn = vi.fn();
    coApp.editorActions.register({
      id: 'plugin.preview',
      label: '预览',
      icon: <span data-testid="action-icon">▶</span>,
      fn,
    });
    const { container, getByTestId } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    expect(getByTestId('action-icon')).toBeDefined();
    const iconBtn = container.querySelector(
      'button[aria-label=预览]',
    ) as HTMLButtonElement;
    fireEvent.click(iconBtn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('注册无 icon action → ghost Button(label 文案)', () => {
    const t = tab({});
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const fn = vi.fn();
    coApp.editorActions.register({
      id: 'plugin.fmt',
      label: '格式化',
      fn,
    });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '格式化')!;
    expect(btn).toBeDefined();
    fireEvent.click(btn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('when 谓词返 false → 不渲染', () => {
    const t = tab({});
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    coApp.editorActions.register({
      id: 'plugin.x',
      label: '隐藏的',
      when: () => false,
      fn: vi.fn(),
    });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain('隐藏的');
  });

  it('subscribe → 后注册的 action 立即出现', () => {
    const t = tab({});
    useEditorStore.setState({ tabs: [t], activeTabId: t.id });
    const { container } = render(
      <EditorHeader
        onCloseRequest={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain('动态');
    act(() => {
      coApp.editorActions.register({
        id: 'plugin.z',
        label: '动态',
        fn: vi.fn(),
      });
    });
    expect(container.textContent).toContain('动态');
  });
});

describe('EditorHeader — 鼠标点 tab 后焦点回到编辑区', () => {
  // VSCode:点编辑器 tab 即聚焦该编辑器,可直接继续输入。否则焦点停在 tab 上,用户接着打字按键落在 tab。
  function renderWithEditor() {
    const a = tab({ id: '/a.ts', filePath: '/a.ts' });
    const b = tab({ id: '/b.ts', filePath: '/b.ts' });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    return render(
      <div>
        <EditorHeader onCloseRequest={vi.fn()} />
        <div className="cm-content" contentEditable="true" suppressContentEditableWarning data-testid="editor" />
      </div>,
    );
  }

  it('鼠标点击 tab(含已激活 tab)→ 下一帧焦点进入编辑区可编辑元素', async () => {
    const { container, getByTestId } = renderWithEditor();
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role=tab]');
    for (const t of [tabs[1]!, tabs[0]!]) {
      t.focus();
      fireEvent.click(t, { detail: 1, button: 0 });
      await act(async () => {
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      });
      expect(document.activeElement).toBe(getByTestId('editor'));
    }
    expect(useEditorStore.getState().activeTabId).toBe('/a.ts');
  });

  it('键盘激活(Enter / Space 合成 click,detail=0)→ 焦点留在 tab', async () => {
    const { container } = renderWithEditor();
    const t = container.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!;
    t.focus();
    fireEvent.click(t, { detail: 0, button: 0 });
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(document.activeElement).toBe(t);
    expect(useEditorStore.getState().activeTabId).toBe('/b.ts');
  });

  const nextFrame = () =>
    act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });

  it('只读图片预览(data-editor-focus-target)→ 鼠标点 tab 后焦点进入预览视图', async () => {
    const a = tab({ id: '/a.png', filePath: '/a.png' });
    const b = tab({ id: '/b.png', filePath: '/b.png' });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    const { container, getByTestId } = render(
      <div>
        <EditorHeader onCloseRequest={vi.fn()} />
        <div tabIndex={0} data-editor-focus-target="" data-testid="viewer" />
      </div>,
    );
    const t = container.querySelectorAll<HTMLElement>('[role=tab]')[1]!;
    t.focus();
    fireEvent.click(t, { detail: 1, button: 0 });
    await nextFrame();
    expect(document.activeElement).toBe(getByTestId('viewer'));
  });

  it('编辑区没有落点(Markdown 预览等)且焦点已丢到 body(面板内容被重挂)→ 焦点回到被点的 tab', async () => {
    const a = tab({ id: '/a.md', filePath: '/a.md' });
    const b = tab({ id: '/b.md', filePath: '/b.md' });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    const { container } = render(
      <div>
        <EditorHeader onCloseRequest={vi.fn()} />
        <div className="ProseMirror" contentEditable="false" suppressContentEditableWarning />
      </div>,
    );
    const t = container.querySelectorAll<HTMLElement>('[role=tab]')[1]!;
    t.focus();
    fireEvent.click(t, { detail: 1, button: 0 });
    t.blur();
    expect(document.activeElement).toBe(document.body);
    await nextFrame();
    expect(document.activeElement).toBe(container.querySelector('[role=tab][aria-selected="true"]'));
    expect(document.activeElement?.textContent).toContain('b.md');
  });

  it('编辑区没有落点、焦点已被移到面板外 → 不抢焦点', async () => {
    const a = tab({ id: '/a.md', filePath: '/a.md' });
    const b = tab({ id: '/b.md', filePath: '/b.md' });
    useEditorStore.setState({ tabs: [a, b], activeTabId: a.id });
    const { container, getByTestId } = render(
      <div>
        <div>
          <EditorHeader onCloseRequest={vi.fn()} />
        </div>
        <button data-testid="outside" />
      </div>,
    );
    const t = container.querySelectorAll<HTMLElement>('[role=tab]')[1]!;
    t.focus();
    fireEvent.click(t, { detail: 1, button: 0 });
    getByTestId('outside').focus();
    await nextFrame();
    expect(document.activeElement).toBe(getByTestId('outside'));
  });

  // VSCode editorGroupView handleTitleClickOrTouch:标题区主键 mousedown(操作按钮除外)→ setTimeout 后 group.focus()(聚焦活动编辑器)。
  // 此前单击空白处焦点停在组面板根,接着打的字丢失(第 332 轮 B1)。
  it('主键按下 tab 栏空白处(tablist / 外层容器)→ 下一帧焦点进入编辑区', async () => {
    const { container, getByTestId } = renderWithEditor();
    const tablist = container.querySelector<HTMLElement>('[role=tablist]')!;
    for (const target of [tablist, tablist.parentElement!]) {
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.mouseDown(target, { button: 0 });
      await nextFrame();
      expect(document.activeElement).toBe(getByTestId('editor'));
    }
  });

  it('右键 / mac ⌃ 单击 / 按在 tab 上 → 不经此路径聚焦编辑区', async () => {
    const { container } = renderWithEditor();
    const tablist = container.querySelector<HTMLElement>('[role=tablist]')!;
    const t = container.querySelector<HTMLElement>('[role=tab]')!;
    fireEvent.mouseDown(tablist, { button: 2 });
    fireEvent.mouseDown(t, { button: 0 });
    await nextFrame();
    expect(document.activeElement).toBe(document.body);
    // mac 上 ⌃ 单击是右键(VSCode `isMacintosh && e.ctrlKey` 除外)
    const spy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      fireEvent.mouseDown(tablist, { button: 0, ctrlKey: true });
      await nextFrame();
      expect(document.activeElement).toBe(document.body);
    } finally {
      spy.mockRestore();
    }
  });
});
