// @vitest-environment jsdom
// Markdown(Milkdown)视图重挂载(切 tab / 切模式 / 外部修改重载)后恢复该 tab 的滚动位置。见同目录 README.md。
import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  mounted: [] as Array<() => void>,
  focus: null as null | ((...args: unknown[]) => void),
  root: null as HTMLElement | null,
  hold: vi.fn((..._args: unknown[]) => () => {}),
}));
vi.mock('../../panels/Editor/markdown-scroll-hold', () => ({ holdScrollAnchor: (...args: unknown[]) => h.hold(...args) }));

vi.mock('@milkdown/crepe', () => ({
  CrepeFeature: {},
  Crepe: vi.fn().mockImplementation(function (opts: { root: HTMLElement }) {
    const view = {
      // 编辑区 DOM 在滚动容器里(同真实 Crepe:视图挂在 root 下)
      dom: opts.root,
      root: document,
      updateRoot: () => {},
      focus: () => h.focus?.(),
    };
    return {
      create: async () => ({}),
    setReadonly: vi.fn(),
      editor: { ctx: { get: () => view }, config: () => {}, use: () => {}, remove: async () => {} },
      on: (fn: (l: unknown) => void) =>
        fn({ mounted: (cb: () => void) => h.mounted.push(cb), updated: () => {} }),
    };
  }),
}));
vi.mock('@milkdown/react', () => ({
  Milkdown: () => <div data-testid="milkdown" ref={(el) => { h.root = el; }} />,
  MilkdownProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useEditor: (init: (root: HTMLElement) => unknown) => {
    const React_ = React;
    React_.useEffect(() => {
      init(h.root ?? document.createElement('div'));
    }, []);
  },
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import {
  clearEditorViewStates,
  markdownScrollTopOf,
  saveMarkdownModeAnchor,
  saveMarkdownScrollTop,
} from '../../panels/Editor/editor-view-state-cache';
import { revealInMarkdown } from '../../panels/Editor/markdown-reveal-registry';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { requestEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { focusContentTarget } from '../../lib/content-focus-target';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

function mount(tabId: string) {
  h.mounted = [];
  const r = render(<MilkdownEditor key={tabId} tabId={tabId} defaultValue="# hi" />);
  const scroller = r.container.querySelector('.overflow-auto') as HTMLElement;
  const ready = () => act(() => h.mounted.forEach((cb) => cb()));
  return { ...r, scroller, ready };
}

beforeEach(() => {
  clearEditorViewStates();
  h.focus = null;
  useEditorStore.setState({ tabs: [createTab('/w/a.md', '# hi'), createTab('/w/b.md', '# hi')], activeTabId: '/w/a.md' });
});
afterEach(() => cleanup());

describe('Milkdown 视图重挂载恢复滚动位置', () => {
  it('滚动后卸载,同 tab 重挂且编辑器就绪 → 恢复到原滚动位置', async () => {
    const first = mount('/w/a.md');
    first.ready();
    first.scroller.scrollTop = 420;
    fireEvent.scroll(first.scroller);
    first.unmount();

    const second = mount('/w/a.md');
    expect(second.scroller.scrollTop).toBe(0);
    second.ready();
    await nextFrame();
    expect(second.scroller.scrollTop).toBe(420);
  });

  it('各 tab 的滚动位置互不影响', async () => {
    const a = mount('/w/a.md');
    a.ready();
    a.scroller.scrollTop = 300;
    fireEvent.scroll(a.scroller);
    a.unmount();

    const b = mount('/w/b.md');
    b.ready();
    await nextFrame();
    expect(b.scroller.scrollTop).toBe(0);
  });

  it('重命名后以新 id 挂载 → 滚动位置跟随', async () => {
    const a = mount('/w/a.md');
    a.ready();
    a.scroller.scrollTop = 250;
    fireEvent.scroll(a.scroller);
    useEditorStore.getState().renamePath('/w/a.md', '/w/c.md');
    a.unmount();

    const c = mount('/w/c.md');
    c.ready();
    await nextFrame();
    expect(c.scroller.scrollTop).toBe(250);
  });

  it('就绪时把 view.focus() 登记为可编辑区的聚焦方式(点 tab / dock tab / 重启恢复聚焦都走它,不被拉回光标处)', () => {
    const focus = vi.fn();
    h.focus = focus;
    const a = mount('/w/a.md');
    a.ready();
    const dom = h.root!;
    const domFocus = vi.spyOn(dom, 'focus');
    focusContentTarget(dom);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(domFocus).not.toHaveBeenCalled();
  });

  it('恢复完成前的中间滚动值(内容尚未撑开被夹小等)不写进缓存', async () => {
    const first = mount('/w/a.md');
    first.ready();
    first.scroller.scrollTop = 1056;
    fireEvent.scroll(first.scroller);
    first.unmount();

    const second = mount('/w/a.md');
    second.ready();
    second.scroller.scrollTop = 300; // 恢复期间的中间值
    fireEvent.scroll(second.scroller);
    expect(markdownScrollTopOf('/w/a.md')).toBe(1056);
    await nextFrame();
    expect(second.scroller.scrollTop).toBe(1056);
    // 恢复完成后的滚动照常记录
    second.scroller.scrollTop = 700;
    fireEvent.scroll(second.scroller);
    expect(markdownScrollTopOf('/w/a.md')).toBe(700);
  });

  it('切 tab 回来(同模式锚点)→ 像素恢复后按锚点守住;同时有待兑现的打开并定位 → 不守住(定位优先,不被拉回)', async () => {
    const back = async (pendingReveal: boolean) => {
      saveMarkdownScrollTop('/w/a.md', 300);
      saveMarkdownModeAnchor('/w/a.md', { mode: 'edit', topLine: 5, topOffset: 4 });
      const reveal = pendingReveal ? revealInMarkdown('/w/a.md', { line: 70 }, PRIMARY_EDITOR_GROUP_ID) : null;
      const a = mount('/w/a.md');
      a.ready();
      await nextFrame();
      await reveal;
      a.unmount();
    };
    await back(false);
    expect(h.hold).toHaveBeenCalledTimes(1);
    h.hold.mockClear();
    await back(true);
    expect(h.hold).not.toHaveBeenCalled();
  });

  it('编辑器就绪后可接收「聚焦该 tab」请求(就绪前发出的请求在就绪时兑现)', async () => {
    const focus = vi.fn();
    h.focus = focus;
    const a = mount('/w/a.md');
    requestEditorFocus('/w/a.md');
    await nextFrame();
    expect(focus).not.toHaveBeenCalled();
    a.ready();
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
