// @vitest-environment jsdom
// 资源管理器树内查找(VSCode list.find / FindController)。见同目录 README。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string, o?: unknown) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string, o?: unknown) => Promise<{ ok: true }> },
}));

// /work:alpha/(apple.md, inner.ts)、beta.ts、bravo.ts、charlie.ts、delta/(dx.ts)、readme.md
const fsTree = new Map<string, FileEntry[]>([
  [
    '/work',
    [
      { path: '/work/alpha', name: 'alpha', isDirectory: true },
      { path: '/work/delta', name: 'delta', isDirectory: true },
      { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
      { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
      { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
      { path: '/work/readme.md', name: 'readme.md', isDirectory: false },
    ],
  ],
  [
    '/work/alpha',
    [
      { path: '/work/alpha/apple.md', name: 'apple.md', isDirectory: false },
      { path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false },
    ],
  ],
  ['/work/delta', [{ path: '/work/delta/dx.ts', name: 'dx.ts', isDirectory: false }]],
]);

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({ useEditorFile: () => h.editorFile }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { useEditorStore } from '../../stores/editor.store';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { setLocale } from '@/i18n';

const row = (container: HTMLElement, p: string) => container.querySelector(`[title="${p}"]`) as HTMLElement | null;
const marks = (container: HTMLElement, p: string) =>
  Array.from(row(container, p)?.querySelectorAll('mark') ?? []).map((m) => m.textContent);
const findInput = () => screen.queryByRole('textbox', { name: /^Type to (search|filter)$/ }) as HTMLInputElement | null;

let originalPlatform: PropertyDescriptor | undefined;

async function mount(expanded: string[] = ['/work/alpha']) {
  useExplorerStore.setState({ expandedPaths: new Set(expanded) });
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/alpha/inner.ts') ?? row(r.container, '/work/beta.ts')).not.toBeNull());
  await waitFor(() => expect(row(r.container, '/work/readme.md')).not.toBeNull());
  return r;
}

async function focusRow(container: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
  row(container, p)!.focus();
}

function key(el: Element, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
}

/** 在树里按 ⌥⌘F(mac)打开查找条,键入查找词并等防抖后的匹配生效。 */
async function openFind(container: HTMLElement, from: string, query?: string) {
  await focusRow(container, from);
  key(row(container, from)!, { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true });
  await waitFor(() => expect(findInput()).not.toBeNull());
  if (query !== undefined) await type(query);
}

async function type(query: string) {
  act(() => {
    fireEvent.change(findInput()!, { target: { value: query } });
  });
  await act(() => new Promise((r) => setTimeout(r, 150)));
}

const focusedRowTitle = (container: HTMLElement) =>
  container.querySelector('[role=treeitem][tabindex="0"]')?.getAttribute('title');

beforeEach(() => {
  setLocale('en');
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  useEditorStore.setState({ activeTabId: null });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

describe('打开查找条', () => {
  it('树里按 ⌥⌘F → 树顶出现查找条,输入框获焦(读屏名称「Type to search」)', async () => {
    const { container } = await mount();
    expect(findInput()).toBeNull();
    await openFind(container, '/work/beta.ts');
    expect(document.activeElement).toBe(findInput());
  });

  it('Windows / Linux:Ctrl+Alt+F', async () => {
    Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true });
    await waitFor(() => expect(findInput()).not.toBeNull());
  });

  it('树里直接键入仍是前缀跳转,不打开查找条', async () => {
    const { container } = await mount();
    await focusRow(container, '/work/beta.ts');
    key(row(container, '/work/beta.ts')!, { key: 'c', code: 'KeyC' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/charlie.ts'));
    expect(findInput()).toBeNull();
  });
});

describe('高亮模式', () => {
  it('命中项的命中字符高亮;不命中的行照常显示、无高亮;命中数播报', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    await waitFor(() => expect(marks(container, '/work/beta.ts')).toEqual(['b', 't']));
    expect(marks(container, '/work/bravo.ts')).toEqual(['b', 't']);
    expect(row(container, '/work/charlie.ts')).not.toBeNull();
    expect(marks(container, '/work/charlie.ts')).toEqual([]);
    expect(screen.getByText('2 results').getAttribute('role')).toBe('status');
  });

  it('键入后树焦点移到当前项或其后第一个命中项(首尾相接),DOM 焦点留在查找框,不改选中', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    // readme.md 在末尾 → 从头接着找到 beta.ts
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    expect(document.activeElement).toBe(findInput());
    expect(row(container, '/work/readme.md')!.getAttribute('aria-selected')).toBe('true');
  });

  it('只查显示中的行:折叠目录里的项不命中', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', 'dx');
    await waitFor(() => expect(screen.getByText('No results')).toBeTruthy());
  });

  it('无命中 → 「No results」', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', 'zzz');
    expect(screen.getByText('No results')).toBeTruthy();
    expect(findInput()!.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('筛选模式', () => {
  it('打开「Filter」→ 只留命中项与其祖先目录;占位改为「Type to filter」', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', 'inn');
    const filter = screen.getByRole('button', { name: 'Filter' });
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      fireEvent.click(filter);
    });
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(row(container, '/work/beta.ts')).toBeNull());
    expect(row(container, '/work/alpha/inner.ts')).not.toBeNull();
    expect(row(container, '/work/alpha')).not.toBeNull();
    expect(row(container, '/work/alpha/apple.md')).toBeNull();
    expect(findInput()!.getAttribute('placeholder')).toBe('Type to filter');
  });

  it('读屏的「第几项,共几项」按显示中的行计算(VSCode visibleChildIndex / visibleChildrenCount);高亮模式按全部子项', async () => {
    const { container } = await mount();
    const pos = (p: string) => {
      const el = row(container, p)!;
      return [el.getAttribute('aria-posinset'), el.getAttribute('aria-setsize'), el.getAttribute('aria-level')];
    };
    await openFind(container, '/work/beta.ts', 'bt');
    await waitFor(() => expect(marks(container, '/work/bravo.ts')).toEqual(['b', 't']));
    // 高亮模式:全部显示,按全部子项(根下 6 项:alpha、delta、beta、bravo、charlie、readme)
    expect(pos('/work/beta.ts')).toEqual(['3', '6', '1']);
    expect(pos('/work/bravo.ts')).toEqual(['4', '6', '1']);
    expect(pos('/work/alpha/inner.ts')).toEqual(['2', '2', '2']);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')).toBeNull());
    expect(pos('/work/beta.ts')).toEqual(['1', '2', '1']);
    expect(pos('/work/bravo.ts')).toEqual(['2', '2', '1']);
    await type('inn');
    await waitFor(() => expect(row(container, '/work/beta.ts')).toBeNull());
    expect(pos('/work/alpha')).toEqual(['1', '1', '1']);
    expect(pos('/work/alpha/inner.ts')).toEqual(['1', '1', '2']);
    // 关闭查找 → 恢复按全部子项
    key(findInput()!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(row(container, '/work/beta.ts')).not.toBeNull());
    expect(pos('/work/alpha')).toEqual(['1', '6', '1']);
    expect(pos('/work/alpha/inner.ts')).toEqual(['2', '2', '2']);
  });

  it('无命中:树为空,不显示「文件夹为空」,查找条仍在', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', 'zzz');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(container.querySelectorAll('[role=treeitem]')).toHaveLength(0));
    expect(screen.queryByText('This folder is empty')).toBeNull();
    expect(findInput()).not.toBeNull();
  });

  /** 筛选「inn」:只剩 alpha 与 alpha/inner.ts(被筛掉:apple.md、delta、beta.ts…);焦点在 inner.ts。 */
  async function filterInner(container: HTMLElement) {
    await openFind(container, '/work/beta.ts', 'inn');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(row(container, '/work/beta.ts')).toBeNull());
    expect(container.querySelectorAll('[role=treeitem]')).toHaveLength(2);
    await focusRow(container, '/work/alpha/inner.ts');
  }
  /** 关闭查找(树里 Esc)后看各行的选中状态:被筛掉的行这时才重新渲染。 */
  async function selectedAfterClose(container: HTMLElement, from: string): Promise<string[]> {
    key(row(container, from)!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(row(container, '/work/beta.ts')).not.toBeNull());
    return Array.from(container.querySelectorAll('[role=treeitem][aria-selected="true"]')).map((el) => el.getAttribute('title')!);
  }

  it('只有一个命中时 ↑ / ↓ / Home / End 也只在显示中的行间移动,不落到被筛掉的行(VSCode FindFilter)', async () => {
    const { container } = await mount();
    await filterInner(container);
    const inner = row(container, '/work/alpha/inner.ts')!;
    key(inner, { key: 'ArrowDown', code: 'ArrowDown' });
    expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts');
    key(inner, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha'));
    key(row(container, '/work/alpha')!, { key: 'End', code: 'End' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
    key(row(container, '/work/alpha/inner.ts')!, { key: 'Home', code: 'Home' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha'));
    // → 在已展开的 alpha 上:第一个子项 apple.md 被筛掉 → 不动(VSCode list.expand 只在子项可见时移过去)
    key(row(container, '/work/alpha')!, { key: 'ArrowRight', code: 'ArrowRight' });
    expect(focusedRowTitle(container)).toBe('/work/alpha');
    // 方向键只移焦点(VSCode explorer 无 selectionNavigation):选中仍是单击的 inner.ts,被筛掉的行没进选中
    expect(await selectedAfterClose(container, '/work/alpha')).toEqual(['/work/alpha/inner.ts']);
  });

  it('⇧↓ / ⇧↑ 扩选只经过显示中的行,被筛掉的行不进入选中', async () => {
    const { container } = await mount();
    await filterInner(container);
    // 末行再 ⇧↓:库会走到被筛掉的 delta 并选中它
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts');
    // ⇧↑ 越过被筛掉的 apple.md 直接到 alpha
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowUp', code: 'ArrowUp', shiftKey: true });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha'));
    expect((await selectedAfterClose(container, '/work/alpha')).sort()).toEqual(['/work/alpha', '/work/alpha/inner.ts']);
  });

  it('↓ 把焦点移出选区后 ⇧↓:新选区从原焦点开始,原选中的项不再选中(VSCode expandMultiSelection)', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', '.ts');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(row(container, '/work/readme.md')).toBeNull());
    await focusRow(container, '/work/alpha/inner.ts');
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/bravo.ts'));
    expect((await selectedAfterClose(container, '/work/bravo.ts')).sort()).toEqual(['/work/beta.ts', '/work/bravo.ts']);
  });

  it('筛选模式 ↓ 之后锚点在新焦点:⇧↓ 开出新选区后 Shift+单击从它扩(VSCode navigate setAnchor)', async () => {
    const { container } = await mount();
    await openFind(container, '/work/beta.ts', '.ts');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(row(container, '/work/readme.md')).toBeNull());
    await focusRow(container, '/work/alpha/inner.ts');
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    key(row(container, '/work/beta.ts')!, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/bravo.ts'));
    act(() => {
      fireEvent.click(row(container, '/work/charlie.ts')!, { shiftKey: true });
    });
    await waitFor(() => expect(row(container, '/work/charlie.ts')!.getAttribute('aria-selected')).toBe('true'));
    row(container, '/work/charlie.ts')!.focus();
    expect((await selectedAfterClose(container, '/work/charlie.ts')).sort()).toEqual([
      '/work/beta.ts',
      '/work/bravo.ts',
      '/work/charlie.ts',
    ]);
  });

  it('Shift+单击的范围选不把中间被筛掉的行选进来', async () => {
    const { container } = await mount();
    await filterInner(container);
    // 锚点 inner.ts(filterInner 已单击它),Shift+单击 alpha:范围 alpha..inner.ts 中间夹着被筛掉的 apple.md
    act(() => {
      fireEvent.click(row(container, '/work/alpha')!, { shiftKey: true });
    });
    await waitFor(() => expect(row(container, '/work/alpha')!.getAttribute('aria-selected')).toBe('true'));
    row(container, '/work/alpha')!.focus();
    expect((await selectedAfterClose(container, '/work/alpha')).sort()).toEqual(['/work/alpha', '/work/alpha/inner.ts']);
  });

  /** 筛选「d」(命中 delta、readme.md),再在树里经 ↑ 落到 delta 并 → 展开它。 */
  async function filterAndExpandDelta(container: HTMLElement) {
    await openFind(container, '/work/beta.ts', 'd');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    await waitFor(() => expect(row(container, '/work/beta.ts')).toBeNull());
    await focusRow(container, '/work/readme.md');
    key(row(container, '/work/readme.md')!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/delta'));
    row(container, '/work/delta')!.focus();
    key(row(container, '/work/delta')!, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(row(container, '/work/delta/dx.ts')).not.toBeNull());
    expect(useExplorerStore.getState().expandedPaths.has('/work/delta')).toBe(true);
  }

  it('关闭查找后恢复开始筛选时的展开状态(筛选期间展开的目录收起)', async () => {
    const { container } = await mount();
    await filterAndExpandDelta(container);
    key(row(container, '/work/delta')!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(useExplorerStore.getState().expandedPaths.has('/work/delta')).toBe(false));
    expect(useExplorerStore.getState().expandedPaths.has('/work/alpha')).toBe(true);
    await waitFor(() => expect(row(container, '/work/beta.ts')).not.toBeNull());
    expect(row(container, '/work/delta/dx.ts')).toBeNull();
  });

  it('恢复展开状态时焦点项的祖先保持展开,焦点留在原处', async () => {
    const { container } = await mount();
    await filterAndExpandDelta(container);
    key(row(container, '/work/delta')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/delta/dx.ts'));
    key(row(container, '/work/delta/dx.ts')!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(findInput()).toBeNull());
    expect(useExplorerStore.getState().expandedPaths.has('/work/delta')).toBe(true);
    expect(focusedRowTitle(container)).toBe('/work/delta/dx.ts');
  });
});

describe('在命中项间移动 / 打开 / 关闭', () => {
  it('查找框里 ↓ / ↑ 移到下一个 / 上一个命中项(树焦点 + 选中),DOM 焦点留在框里', async () => {
    const { container } = await mount();
    await openFind(container, '/work/alpha/apple.md', 'ts');
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
    key(findInput()!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    expect(row(container, '/work/beta.ts')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(findInput());
    key(findInput()!, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
  });

  it('树里命中 > 1:↑ / ↓ / End 只落在命中项上,到头不动', async () => {
    const { container } = await mount();
    await openFind(container, '/work/alpha/apple.md', 'ts');
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
    row(container, '/work/alpha/inner.ts')!.focus();
    // 上面是不命中的 apple.md:不落过去
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts');
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowDown', code: 'ArrowDown' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    // 末尾是不命中的 readme.md:End 落到最后一个命中项 charlie.ts
    key(row(container, '/work/beta.ts')!, { key: 'End', code: 'End' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/charlie.ts'));
  });

  /** 可视高度设为 n 行(行高 28)、滚动到第 top 行。 */
  function viewport(container: HTMLElement, n: number, top: number) {
    const scroller = container.querySelector('[role="tree"]')!.parentElement!;
    Object.defineProperty(scroller, 'clientHeight', { value: 28 * n, configurable: true });
    scroller.scrollTop = 28 * top;
  }

  it('树里命中 > 1:PageDown 也只落在命中项上(VSCode focusNextPage 的 focusNavigationFilter)', async () => {
    const { container } = await mount();
    // 行:alpha、apple.md、inner.ts、delta、beta.ts、bravo.ts、charlie.ts、readme.md;「ts」命中 inner / beta / bravo / charlie
    await openFind(container, '/work/alpha/apple.md', 'ts');
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
    row(container, '/work/alpha/inner.ts')!.focus();
    // 可视区 [inner.ts, delta]:可视区末行 delta 不命中 → 不落过去
    viewport(container, 2, 2);
    key(row(container, '/work/alpha/inner.ts')!, { key: 'PageDown', code: 'PageDown' });
    await waitFor(() => expect(focusedRowTitle(container)).not.toBe('/work/alpha/inner.ts'));
    expect(focusedRowTitle(container)).toBe('/work/bravo.ts');
  });

  it('筛选模式命中 > 1:PageUp 不落到保留的祖先目录', async () => {
    const { container } = await mount();
    await openFind(container, '/work/alpha/apple.md', 'ts');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    });
    // 行:alpha(祖先)、inner.ts、beta.ts、bravo.ts、charlie.ts
    await waitFor(() => expect(row(container, '/work/readme.md')).toBeNull());
    await focusRow(container, '/work/beta.ts');
    viewport(container, 3, 0);
    key(row(container, '/work/beta.ts')!, { key: 'PageUp', code: 'PageUp' });
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/alpha/inner.ts'));
  });

  it('查找框里 Enter:焦点所在的命中文件打开并把焦点交给编辑器(同树里 Enter)', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    key(findInput()!, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(h.openFileByPath).toHaveBeenCalledWith('/work/beta.ts', { preview: false, onSuperseded: expect.any(Function) }));
  });

  it('Esc(查找框)→ 关闭,高亮清除,DOM 焦点回树的焦点项(停在命中项上)', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    await waitFor(() => expect(focusedRowTitle(container)).toBe('/work/beta.ts'));
    key(findInput()!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(findInput()).toBeNull());
    expect(marks(container, '/work/beta.ts')).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/beta.ts')));
  });

  it('关闭后再打开:上次的查找词预填并全选', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    key(findInput()!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(findInput()).toBeNull());
    await openFind(container, '/work/readme.md');
    const input = findInput()!;
    expect(input.value).toBe('bt');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2]);
    await waitFor(() => expect(marks(container, '/work/beta.ts')).toEqual(['b', 't']));
  });

  it('关闭按钮 → 关闭查找', async () => {
    const { container } = await mount();
    await openFind(container, '/work/readme.md', 'bt');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    });
    await waitFor(() => expect(findInput()).toBeNull());
    expect(marks(container, '/work/beta.ts')).toEqual([]);
  });
});
