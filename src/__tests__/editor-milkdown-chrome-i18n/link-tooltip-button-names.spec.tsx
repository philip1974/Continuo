// @vitest-environment jsdom
// BDD: Markdown Edit 模式链接气泡的图标按钮(复制 / 编辑 / 删除链接,链接输入框的确认)有可访问名称与悬停提示,随应用语言。
// Crepe 原样是只带 SVG 的 <span>(无名称);构建期补丁(scripts/vite-milkdown-link-href.ts)补 role="button" + aria-label / title,
// 文案经 linkTooltipConfig 的 continuoButtonLabel 取自 catalog。真实 Crepe 跑打过补丁的产物(milkdown-patched project)。
// 「复制」只查名称,不点击(会写剪贴板)。
import React from 'react';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import type { Plugin } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { getLocale, setLocale, t } from '../../i18n';
import type { Locale } from '../../i18n';
import { patchLinkTooltipConfirm } from '../../../scripts/vite-milkdown-link-href';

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

const initialLocale = getLocale();
beforeAll(() => {
  // 选区变化时虚拟光标插件量光标矩形(jsdom 无布局)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  mocks.instances.length = 0;
  setLocale(initialLocale);
});

async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mount(): Promise<{ view: EditorView; container: HTMLElement }> {
  const { container } = render(<MilkdownEditor tabId="/w/a.md" fileName="/w/a.md" defaultValue={'[site](https://e.test/)\n'} />);
  for (let i = 0; i < 100; i++) {
    try {
      const view = mocks.instances.at(-1)?.editor.ctx.get<EditorView, 'editorView'>('editorView');
      if (view?.state) {
        await tick();
        return { view, container };
      }
    } catch {
      /* 尚未就绪 */
    }
    await tick(10);
  }
  throw new Error('Crepe 未挂载');
}

/** 弹出链接预览气泡:jsdom 无布局(悬停走 posAtCoords 不可用),直接调预览气泡插件视图的 show(参数同上游 mousemove 处理)。 */
async function showPreview(view: EditorView): Promise<void> {
  const pm = view as unknown as { directPlugins: Plugin[]; pluginViews: { show(...a: unknown[]): void }[] };
  const withView = [...pm.directPlugins, ...view.state.plugins].filter((p) => p.spec.view);
  const tooltip = pm.pluginViews[withView.findIndex((p) => (p as unknown as { key: string }).key.startsWith('LINK_PREVIEW_TOOLTIP$'))];
  let from = -1;
  view.state.doc.descendants((node, pos) => {
    if (from < 0 && node.text === 'site') from = pos;
  });
  const mark = view.state.doc.nodeAt(from)!.marks.find((m) => m.type.name === 'link')!;
  await act(async () => {
    tooltip!.show(mark, from, from + 4, new DOMRect());
    await new Promise((r) => setTimeout(r, 0));
  });
}

const PREVIEW_BUTTONS = [
  ['.link-icon', 'panels.editor.md.link.copy'],
  ['.link-edit-button', 'panels.editor.md.link.edit'],
  ['.link-remove-button', 'panels.editor.md.link.remove'],
] as const;

describe.each(['en', 'zh', 'ko'] as const satisfies readonly Locale[])('链接气泡图标按钮的名称(%s)', (locale) => {
  it('预览气泡:复制 / 编辑 / 删除 —— role=button,aria-label 与 title 为界面语言文案', async () => {
    setLocale(locale);
    const { view, container } = await mount();
    await showPreview(view);
    const preview = container.querySelector('.milkdown-link-preview .link-preview')!;
    expect(preview).not.toBeNull();
    for (const [sel, key] of PREVIEW_BUTTONS) {
      const btn = preview.querySelector(sel)!;
      expect(btn, sel).not.toBeNull();
      expect(btn.getAttribute('role'), sel).toBe('button');
      expect(btn.getAttribute('aria-label'), sel).toBe(t(key));
      expect(btn.getAttribute('title'), sel).toBe(t(key));
      expect(t(key).length, sel).toBeGreaterThan(0);
    }
  });

  it('点「编辑」打开的链接输入框:确认按钮同样有名称', async () => {
    setLocale(locale);
    const { view, container } = await mount();
    await showPreview(view);
    const edit = container.querySelector('.milkdown-link-preview .link-edit-button')!;
    await act(async () => {
      edit.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    const confirm = container.querySelector('.milkdown-link-edit .link-edit .confirm');
    expect(confirm, '编辑输入框里应有确认按钮(已有地址)').not.toBeNull();
    expect(confirm!.getAttribute('role')).toBe('button');
    expect(confirm!.getAttribute('aria-label')).toBe(t('panels.editor.md.link.confirm'));
    expect(confirm!.getAttribute('title')).toBe(t('panels.editor.md.link.confirm'));
  });
});

describe('构建期补丁锚点', () => {
  it('link-tooltip 产物里四个图标按钮都被补上名称(上游改动锚点对不上即报错)', () => {
    // @milkdown/components 不是直接依赖:经 crepe → kit 的 pnpm 兄弟目录找到(同 milkdown-table-editing/table-block-patches)
    const sibling = (dir: string, name: string): string => realpathSync(path.join(realpathSync(dir), '..', name));
    const crepeDir = realpathSync(path.resolve(__dirname, '../../../node_modules/@milkdown/crepe'));
    const components = sibling(sibling(crepeDir, 'kit'), 'components');
    const code = readFileSync(path.join(components, 'lib/link-tooltip/index.js'), 'utf-8');
    expect(code).not.toContain('continuoButtonLabel');
    const patched = patchLinkTooltipConfirm(code);
    for (const cls of ['link-icon', 'link-edit-button', 'link-remove-button', 'confirm']) {
      expect(patched).toContain(`class: "button ${cls}", role: "button", "aria-label": config.value.continuoButtonLabel?.("${cls}")`);
    }
  });
});
