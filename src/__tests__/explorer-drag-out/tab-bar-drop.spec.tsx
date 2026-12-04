// @vitest-environment jsdom
// BDD:树拖出的文件拖到编辑器组的 tab 栏 → 高亮 tab 栏,放下在该组常驻打开(不拆分)。见同目录 README「行为 2」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { EXPLORER_DRAG_MIME } from '@/lib/explorer-drag';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { coApp } from '@/plugins/co-app';
import { EditorActionRegistry } from '@/plugins/registries/EditorActionRegistry';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(async (p: string) => ({ ok: true as const, data: `// ${p}` })),
}));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));

import { EditorHeader } from '@/panels/Editor/EditorHeader';

function dataTransfer(entries: unknown, types = [EXPLORER_DRAG_MIME]) {
  const data = new Map([[EXPLORER_DRAG_MIME, JSON.stringify(entries)]]);
  return { types, dropEffect: 'none', getData: (f: string) => data.get(f) ?? '' };
}

beforeEach(() => {
  (coApp as { editorActions: EditorActionRegistry }).editorActions = new EditorActionRegistry();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
  useEditorStore.getState().openTab(createTab('/w/readme.md', ''));
});
afterEach(() => cleanup());

const tabBar = () => screen.getByRole('tablist').closest('[data-editor-tab-bar]') as HTMLElement;

describe('拖到 tab 栏', () => {
  it('树拖出经过 → 接管(preventDefault,copy)并高亮;离开取消高亮;放下 → 文件在本组常驻打开、文件夹跳过', async () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    const bar = tabBar();
    const dt = dataTransfer([
      { path: '/w/a.ts', isDirectory: false },
      { path: '/w/src', isDirectory: true },
    ]);
    const over = fireEvent.dragOver(bar, { dataTransfer: dt });
    expect(over).toBe(false); // 已 preventDefault
    expect(dt.dropEffect).toBe('copy');
    // 落点底色 = dock 落点同一 token(--md-drop-background,bg-drop);HC 轮廓由 high-contrast.css 按 data-tab-bar-drop 画
    expect(bar.className).toContain('bg-drop');
    expect(bar.className).not.toMatch(/\b(bg|ring)-accent/);
    expect(bar.hasAttribute('data-tab-bar-drop')).toBe(true);
    fireEvent.dragLeave(bar, { dataTransfer: dt, relatedTarget: document.body });
    expect(bar.className).not.toContain('bg-drop');
    expect(bar.hasAttribute('data-tab-bar-drop')).toBe(false);

    fireEvent.dragOver(bar, { dataTransfer: dt });
    await act(async () => {
      fireEvent.drop(bar, { dataTransfer: dt });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(bar.className).not.toContain('bg-drop');
    const s = useEditorStore.getState();
    expect(s.tabs.map((t) => t.filePath)).toEqual(['/w/readme.md', '/w/a.ts']);
    expect(s.previewTabs.size).toBe(0);
    expect(mocks.readFile).toHaveBeenCalledTimes(1);
  });

  it('普通文本拖动 → 不接管、不高亮', () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    const bar = tabBar();
    const dt = dataTransfer([], ['text/plain']);
    expect(fireEvent.dragOver(bar, { dataTransfer: dt })).toBe(true);
    expect(bar.className).not.toContain('bg-drop');
  });
});

// VSCode multiEditorTabsControl:落在 tab 左半 = 它前面,右半 = 它后面,空白处 = 末尾;新文件插入、已打开的移过去;落点画竖线。
describe('拖到 tab 栏:按落点插入 / 移动', () => {
  const TAB_W = 100;
  const names = () => useEditorStore.getState().tabs.map((t) => t.filePath.split('/').pop());
  /** 第 i 个 tab 占 [i*100, i*100+100)。 */
  function layoutTabs(bar: HTMLElement) {
    bar.getBoundingClientRect = () => ({ left: 0, right: 800, width: 800, top: 0, bottom: 36, height: 36, x: 0, y: 0, toJSON: () => ({}) });
    screen.getAllByRole('tab').forEach((tab, i) => {
      tab.getBoundingClientRect = () =>
        ({ left: i * TAB_W, right: i * TAB_W + TAB_W, width: TAB_W, top: 0, bottom: 36, height: 36, x: i * TAB_W, y: 0, toJSON: () => ({}) });
    });
  }
  /** jsdom 没有 DragEvent:clientX 不随 init 带上,手动补。 */
  function drag(kind: 'dragOver' | 'drop', target: HTMLElement, clientX: number, dt: unknown) {
    const event = createEvent[kind](target, { dataTransfer: dt });
    Object.defineProperty(event, 'clientX', { value: clientX });
    fireEvent(target, event);
  }
  async function dropAt(target: HTMLElement, clientX: number, dt: unknown) {
    const bar = tabBar();
    layoutTabs(bar);
    drag('dragOver', target, clientX, dt);
    await act(async () => {
      drag('drop', target, clientX, dt);
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  const tree = (...paths: string[]) => dataTransfer(paths.map((path) => ({ path, isDirectory: false })));
  const tab = (name: RegExp) => screen.getByRole('tab', { name });

  beforeEach(async () => {
    render(<EditorHeader onCloseRequest={vi.fn()} />);
    await dropAt(tabBar(), 999, tree('/w/a.ts'));
    await dropAt(tabBar(), 999, tree('/w/b.ts'));
    expect(names()).toEqual(['readme.md', 'a.ts', 'b.ts']);
  });

  it('新文件放到第一个 tab 左半 → 最前;右半 → 它后面;空白处 → 末尾', async () => {
    await dropAt(tab(/readme\.md/), 10, tree('/w/c.ts'));
    expect(names()).toEqual(['c.ts', 'readme.md', 'a.ts', 'b.ts']);
    expect(useEditorStore.getState().activeTabId).toBe(useEditorStore.getState().tabs[0]!.id);
    await dropAt(tab(/readme\.md/), 190, tree('/w/d.ts'));
    expect(names()).toEqual(['c.ts', 'readme.md', 'd.ts', 'a.ts', 'b.ts']);
  });

  it('已打开的 tab 拖到第一个 tab 左半 → 移到最前', async () => {
    mocks.readFile.mockClear();
    await dropAt(tab(/readme\.md/), 10, tree('/w/b.ts'));
    expect(names()).toEqual(['b.ts', 'readme.md', 'a.ts']);
    expect(mocks.readFile).not.toHaveBeenCalled(); // 已打开的不再读盘
  });

  it('经过 tab 时在落点画竖线(左半 = tab 左缘,右半 = tab 右缘),离开 / 放下后消失', () => {
    const bar = tabBar();
    layoutTabs(bar);
    const dt = tree('/w/c.ts');
    drag('dragOver', tab(/a\.ts/), 110, dt);
    expect(screen.getByTestId('tab-drop-indicator').style.left).toBe('100px');
    drag('dragOver', tab(/a\.ts/), 190, dt);
    expect(screen.getByTestId('tab-drop-indicator').style.left).toBe('200px');
    fireEvent.dragLeave(bar, { dataTransfer: dt, relatedTarget: document.body });
    expect(screen.queryByTestId('tab-drop-indicator')).toBeNull();
  });

  it('从 Finder 拖来的文件放到 tab 上 → 在本组按落点打开(VSCode tab 栏的 URI 放下同样带 index)', async () => {
    const w = window as unknown as { api?: unknown };
    w.api = { window: { getPathForFile: (f: File) => `/outside/${f.name}` } };
    try {
      const files = [new File(['x'], 'notes.txt')];
      const dt = {
        types: ['Files'],
        files,
        items: files.map(() => ({ kind: 'file', type: 'text/plain', webkitGetAsEntry: () => ({ isDirectory: false }) })),
        dropEffect: 'none',
        getData: () => '',
      };
      await dropAt(tab(/a\.ts/), 110, dt);
    } finally {
      delete w.api;
    }
    expect(names()).toEqual(['readme.md', 'notes.txt', 'a.ts', 'b.ts']);
  });
});
