// @vitest-environment jsdom
// 编辑 / 预览模式(真实 Crepe,经 milkdown-patched project 的构建期补丁)点 `javascript:` / `file:` / `data:` / `vbscript:` 链接:
// DOM href 在渲染时被清空(不可被导航),点击仍把链接原地址交给 onLinkClick → EditorPanel 经 resolveLink 拒绝并提示
// blocked_scheme(同源码模式),而不是毫无反应;默认导航照样吞掉。见同目录 README。
import React from 'react';
import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import type { Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';

const mocks = vi.hoisted(() => ({ instances: [] as CrepeType[] }));

vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      mocks.instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({ coApi: { fs: { readImage: vi.fn() } } }));

afterEach(() => {
  cleanup();
  mocks.instances.length = 0;
});

async function waitMounted(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const crepe = mocks.instances.at(-1);
    try {
      if (crepe?.editor.ctx.get<{ state?: unknown }, 'editorView'>('editorView').state) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        return;
      }
    } catch {
      /* 尚未就绪 */
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

const LINKS = {
  js: 'javascript:alert(1)',
  file: 'file:///etc/hosts',
  data: 'data:text/html,x',
  vb: 'vbscript:msgbox(1)',
};
const DOC = `${Object.entries(LINKS).map(([text, href]) => `[${text}](${href})`).join(' ')} [ok](https://e.test/)\n`;

async function setup(readonly: boolean) {
  const onLinkClick = vi.fn();
  const { container } = render(
    <MilkdownEditor tabId="/w/a.md" fileName="/w/a.md" defaultValue={DOC} readonly={readonly} onLinkClick={onLinkClick} />,
  );
  await waitMounted();
  const link = (text: string) =>
    [...container.querySelectorAll('.ProseMirror a')].find((a) => a.textContent === text) as HTMLElement;
  return { onLinkClick, link, container };
}

function editorView() {
  return mocks.instances.at(-1)!.editor.ctx.get<EditorView, 'editorView'>('editorView');
}

function click(target: Element, init?: MouseEventInit): boolean {
  const event = createEvent.click(target, init);
  fireEvent(target, event);
  return event.defaultPrevented;
}

describe('编辑 / 预览模式点危险 scheme 链接:交出原地址(由 EditorPanel 提示),不导航', () => {
  it('预览:普通点击 → onLinkClick 收到原地址;DOM href 仍为空、默认导航被吞掉', async () => {
    const { onLinkClick, link } = await setup(true);
    for (const [text, href] of Object.entries(LINKS)) {
      const a = link(text);
      expect(a.getAttribute('href') ?? '', `${text} 的 DOM href 应在渲染时被清空`).toBe('');
      expect(click(a)).toBe(true);
      expect(onLinkClick).toHaveBeenLastCalledWith(href);
    }
    expect(onLinkClick).toHaveBeenCalledTimes(4);
  });

  it('编辑:⌘ / Ctrl 点击同样交出原地址;普通点击不打开', async () => {
    const { onLinkClick, link } = await setup(false);
    expect(click(link('js'))).toBe(true);
    expect(onLinkClick).not.toHaveBeenCalled();
    expect(click(link('file'), { metaKey: true })).toBe(true);
    expect(onLinkClick).toHaveBeenLastCalledWith(LINKS.file);
    expect(click(link('data'), { ctrlKey: true })).toBe(true);
    expect(onLinkClick).toHaveBeenLastCalledWith(LINKS.data);
  });

  it('编辑:链接气泡里显示的地址(a.link-display,DOM href 为空)普通点击 → onLinkClick 收到原地址', async () => {
    const { onLinkClick, container } = await setup(false);
    const view = editorView();
    // 气泡由悬停链接触发(jsdom 无布局,posAtCoords 不可用):直接调预览气泡(tooltipFactory('LINK_PREVIEW'))插件视图的 show,
    // 参数同上游 mousemove 处理。插件视图按 directPlugins + state.plugins 里带 spec.view 的顺序创建(prosemirror-view)。
    const pm = view as unknown as { directPlugins: Plugin[]; pluginViews: { show(...a: unknown[]): void }[] };
    const withView = [...pm.directPlugins, ...view.state.plugins].filter((p) => p.spec.view);
    const tooltip = pm.pluginViews[withView.findIndex((p) => (p as unknown as { key: string }).key.startsWith('LINK_PREVIEW_TOOLTIP$'))];
    let from = -1;
    view.state.doc.descendants((node, pos) => {
      if (from < 0 && node.text === 'js') from = pos;
    });
    const mark = view.state.doc.nodeAt(from)!.marks.find((m) => m.type.name === 'link')!;
    await act(async () => {
      tooltip!.show(mark, from, from + 2, new DOMRect());
      await new Promise((r) => setTimeout(r, 0));
    });
    const display = container.querySelector('.milkdown-link-preview a.link-display') as HTMLElement;
    expect(display.textContent).toBe(LINKS.js);
    expect(display.getAttribute('href') ?? '').toBe('');
    expect(click(display)).toBe(true);
    expect(onLinkClick).toHaveBeenCalledExactlyOnceWith(LINKS.js);
  });

  it('编辑:光标在危险链接文字里按 ⌘ / Ctrl+Enter → onLinkClick 收到原地址', async () => {
    const { onLinkClick, link } = await setup(false);
    const pm = document.querySelector('.ProseMirror') as HTMLElement;
    // 选区变化时虚拟光标插件量光标矩形(jsdom 无布局)
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    for (const [text, init] of [
      ['vb', { metaKey: true }],
      ['file', { ctrlKey: true }],
    ] as const) {
      document.getSelection()!.collapse(link(text).firstChild, 1);
      fireEvent.keyDown(pm, { key: 'Enter', ...init });
      expect(onLinkClick).toHaveBeenLastCalledWith(LINKS[text]);
    }
    expect(onLinkClick).toHaveBeenCalledTimes(2);
  });

  it('普通链接照旧取 DOM href', async () => {
    const { onLinkClick, link } = await setup(true);
    click(link('ok'));
    expect(onLinkClick).toHaveBeenCalledWith('https://e.test/');
  });
});
