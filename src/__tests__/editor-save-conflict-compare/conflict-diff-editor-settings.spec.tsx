// @vitest-environment jsdom
// BDD:保存冲突差异视图两侧跟随 editor.wordWrap / editor.lineNumbers / editor.lineHeight(VSCode diffEditor.wordWrap 默认 inherit,
// 两侧沿用 editor.lineNumbers / editor.lineHeight),并排与内联都是;设置运行时变化即时生效、不重建视图。见同目录 README 契约 3。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { useEditorStore } from '@/stores/editor.store';
import { ConflictDiffPanel } from '@/panels/Editor/ConflictDiffPanel';
import { CONFLICT_DIFF_TITLE_KEY } from '@/panels/Editor/conflict-diff-constants';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import {
  EDITOR_LINE_NUMBERS,
  EDITOR_SCROLL_BEYOND_LAST_LINE,
  EDITOR_WORD_WRAP,
} from '@/plugins/settings/core-setting-specs';
import { ThemeContext } from '@/theme/ThemeProvider';
import { setLocale } from '@/i18n';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));

vi.mock('@/lib/co-api', () => ({
  coApi: { fs: { readFile: mocks.readFile, onDirChanged: () => () => {} } },
}));
vi.mock('@/lib/announce', () => ({ announce: vi.fn() }));
vi.mock('@/panels/Editor/conflict-compare', () => ({ resolveConflict: vi.fn(async () => true) }));

const PATH = '/work/conflict.txt';
const DISK = 'alpha\nbeta\ngamma\n';
const MINE = 'alpha\nBETA\ngamma\nepsilon\n';

let width = 0;
const realRect = Element.prototype.getBoundingClientRect;

function renderPanel() {
  const params = { tabId: PATH, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'x' } } as const;
  return render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <ConflictDiffPanel params={params} />
    </ThemeContext.Provider>,
  );
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const setSetting = (id: string, value: boolean) => act(() => useSettingsValuesStore.getState().setValue(id, value));
/** 差异区里的所有编辑器(并排两个,内联一个)。 */
const editors = () => [...document.querySelectorAll<HTMLElement>('[data-conflict-diff-editors] .cm-editor')];
const viewOf = (el: HTMLElement) => EditorView.findFromDOM(el)!;
const wraps = (el: HTMLElement) => viewOf(el).contentDOM.classList.contains('cm-lineWrapping');
const lineNumbersHidden = (el: HTMLElement) => el.classList.contains('cm-no-gutters');

/** 该编辑器的主题类里,有规则把 .cm-scroller 行高设为 --wm-editor-line-height(与代码编辑器同一来源)。 */
function lineHeightFollowsSetting(el: HTMLElement): boolean {
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/\s+/g, ' ');
  return Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).some(
    (m) =>
      /line-height: var\(--wm-editor-line-height/.test(m[2]!) &&
      m[1]!.split(',').some((sel) => {
        const parts = sel.trim().split(/\s+/);
        return parts[1] === '.cm-scroller' && parts[0]!.startsWith('.') && el.classList.contains(parts[0]!.slice(1));
      }),
  );
}

beforeEach(() => {
  setLocale('zh');
  width = 0;
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this instanceof HTMLElement && this.hasAttribute('data-conflict-diff-body')) return new DOMRect(0, 0, width, 500);
    return realRect.call(this);
  };
  mocks.readFile.mockResolvedValue({ ok: true, data: DISK });
  useSettingsValuesStore.getState().reset(EDITOR_WORD_WRAP.id);
  useSettingsValuesStore.getState().reset(EDITOR_LINE_NUMBERS.id);
  useEditorStore.setState({
    tabs: [{ id: PATH, filePath: PATH, content: MINE, originalContent: 'orig', dirty: true }],
    activeTabId: PATH,
  });
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = realRect;
  useSettingsValuesStore.getState().reset(EDITOR_WORD_WRAP.id);
  useSettingsValuesStore.getState().reset(EDITOR_LINE_NUMBERS.id);
});

describe.each([
  ['并排', 1200, 2],
  ['内联', 600, 1],
] as const)('%s:两侧跟随 editor.wordWrap / editor.lineNumbers / editor.lineHeight', (_name, w, count) => {
  it('默认不换行、显示行号;行高取 --wm-editor-line-height', async () => {
    width = w;
    renderPanel();
    await flush();
    const eds = editors();
    expect(eds).toHaveLength(count);
    for (const el of eds) {
      expect(wraps(el)).toBe(false);
      expect(lineNumbersHidden(el)).toBe(false);
      expect(el.querySelector('.cm-lineNumbers')).not.toBeNull();
      expect(lineHeightFollowsSetting(el)).toBe(true);
    }
  });

  it('打开时已设 wordWrap=true / lineNumbers=false → 两侧换行、隐藏行号(变更 gutter 仍在)', async () => {
    useSettingsValuesStore.getState().setValue(EDITOR_WORD_WRAP.id, true);
    useSettingsValuesStore.getState().setValue(EDITOR_LINE_NUMBERS.id, false);
    width = w;
    renderPanel();
    await flush();
    for (const el of editors()) {
      expect(wraps(el)).toBe(true);
      expect(lineNumbersHidden(el)).toBe(true);
      expect(el.querySelector('.cm-changeGutter')).not.toBeNull();
    }
  });

  it('设置运行时变化(⌥Z 翻转 editor.wordWrap 同此)→ 两侧即时 reconfigure,不重建视图', async () => {
    width = w;
    renderPanel();
    await flush();
    const before = editors().map(viewOf);
    setSetting(EDITOR_WORD_WRAP.id, true);
    setSetting(EDITOR_LINE_NUMBERS.id, false);
    expect(editors().map(viewOf)).toEqual(before);
    for (const el of editors()) {
      expect(wraps(el)).toBe(true);
      expect(lineNumbersHidden(el)).toBe(true);
    }
    setSetting(EDITOR_WORD_WRAP.id, false);
    setSetting(EDITOR_LINE_NUMBERS.id, true);
    for (const el of editors()) {
      expect(wraps(el)).toBe(false);
      expect(lineNumbersHidden(el)).toBe(false);
    }
  });
});

// 第 155 轮 A1:@codemirror/merge 只在差异块边界对齐两侧;两侧文本区宽度不同(左侧编辑器里 1px 分隔线、两侧行号位数不同)→
// 自动换行时同一未改动长行两侧折行数不同、错位累积。两侧文本区须等宽(真实布局的逐行对齐见 e2e editor-save-conflict-compare)。
describe('并排:两侧文本区等宽(未改动行两侧折行一致)', () => {
  const lines = (n: number, tag: string) => Array.from({ length: n - 1 }, (_, i) => `${tag}${i}`).join('\n') + '\n';
  const cssText = () => [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/\s+/g, ' ');
  const mergeView = () => document.querySelector<HTMLElement>('[data-conflict-diff-editors] .cm-mergeView')!;
  const spacer = () => mergeView().style.getPropertyValue('--conflict-diff-line-number-spacer');

  it('两侧行号 gutter 用同一占位(较长一侧的位数),任一侧行数跨位数即更新', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: lines(101, 'd') });
    useEditorStore.setState({
      tabs: [{ id: PATH, filePath: PATH, content: lines(32, 'm'), originalContent: 'orig', dirty: true }],
      activeTabId: PATH,
    });
    width = 1200;
    renderPanel();
    await flush();
    expect(spacer()).toBe('"999"');
    // 行号 gutter 末尾的占位读这个变量、内边距同行号元素(CodeMirror 基础主题 0 3px 0 5px)
    expect(cssText()).toMatch(
      /\.cm-lineNumbers::after \{[^}]*content: var\(--conflict-diff-line-number-spacer, none\);[^}]*padding: 0 3px 0 5px;/,
    );
    // 「你的版本」长到四位数行 → 占位随之变宽
    const [, b] = editors();
    act(() => viewOf(b!).dispatch({ changes: { from: 0, insert: lines(1000, 'n') } }));
    expect(spacer()).toBe('"9999"');
  });

  it('分隔线画在左栏外层(不占文本区),不画在左侧编辑器上', async () => {
    width = 1200;
    renderPanel();
    await flush();
    expect(cssText()).not.toMatch(/cm-merge-a\s*\{[^}]*border-right/);
    expect(document.querySelector('[data-conflict-diff-editors]')!.className).toContain(
      '[&_.cm-mergeViewEditor:first-child]:border-r',
    );
  });

  it('内联:不设占位(单栏无需对齐)', async () => {
    width = 600;
    renderPanel();
    await flush();
    expect(document.querySelector('[data-conflict-diff-editors] .cm-mergeView')).toBeNull();
    expect(editors()[0]!.closest('[data-conflict-diff-editors]')!.querySelector('[style*="--conflict-diff"]')).toBeNull();
  });
});

// editor.scrollBeyondLastLine(默认开;VSCode 差异编辑器两侧沿用 editor.*):最后一行可滚到顶部。内联 = 自己滚动的编辑器,挂
// scrollPastEnd(内容区底部留白);并排两侧随内容撑高、同在 .cm-mergeView 里滚动 → 在公共容器 .cm-mergeViewEditors 底部留白
//(两侧内容区不留,否则越撑越高)。设置变化即时生效、不重建视图。
describe('滚动超过最后一行(editor.scrollBeyondLastLine)', () => {
  const realClientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
  beforeEach(() => {
    useSettingsValuesStore.getState().reset(EDITOR_SCROLL_BEYOND_LAST_LINE.id);
    Object.defineProperty(Element.prototype, 'clientHeight', {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('cm-mergeView') ? 500 : 0;
      },
    });
  });
  afterEach(() => {
    Object.defineProperty(Element.prototype, 'clientHeight', realClientHeight);
    useSettingsValuesStore.getState().reset(EDITOR_SCROLL_BEYOND_LAST_LINE.id);
  });
  const frame = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

  it('内联:默认内容区底部留白;关掉即时去掉、再开恢复(同一视图)', async () => {
    width = 600;
    renderPanel();
    await flush();
    const view = viewOf(editors()[0]!);
    expect(view.contentDOM.style.paddingBottom).not.toBe('');
    setSetting(EDITOR_SCROLL_BEYOND_LAST_LINE.id, false);
    expect(viewOf(editors()[0]!)).toBe(view);
    expect(view.contentDOM.style.paddingBottom).toBe('');
    setSetting(EDITOR_SCROLL_BEYOND_LAST_LINE.id, true);
    expect(view.contentDOM.style.paddingBottom).not.toBe('');
  });

  it('并排:公共容器底部留白 = 滚动容器高 − 一行 − 文档内边距,两侧内容区不留;关掉即时去掉、再开恢复', async () => {
    width = 1200;
    renderPanel();
    await flush();
    await frame();
    const wrapper = document.querySelector<HTMLElement>('[data-conflict-diff-editors] .cm-mergeViewEditors')!;
    const b = viewOf(editors()[1]!);
    const { top, bottom } = b.documentPadding;
    expect(wrapper.style.paddingBottom).toBe(`${500 - b.defaultLineHeight - top - bottom}px`);
    for (const el of editors()) expect(viewOf(el).contentDOM.style.paddingBottom).toBe('');
    setSetting(EDITOR_SCROLL_BEYOND_LAST_LINE.id, false);
    await frame();
    expect(wrapper.style.paddingBottom).toBe('');
    setSetting(EDITOR_SCROLL_BEYOND_LAST_LINE.id, true);
    await frame();
    expect(wrapper.style.paddingBottom).not.toBe('');
  });
});
