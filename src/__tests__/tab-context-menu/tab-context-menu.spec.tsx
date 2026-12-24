// @vitest-environment jsdom
// BDD:tab 右键菜单(对齐 VSCode 编辑器标签右键菜单)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const h = vi.hoisted(() => ({ writeText: vi.fn(async (_text: string) => {}), reveal: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/plugins/sandbox-sweep', () => ({ getCachedClipboard: () => ({ writeText: h.writeText }) }));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { reveal: h.reveal } } }));

import { tabCloseTargets } from '@/lib/tab-close-targets';
import { nextBatchCloseStep } from '@/panels/Editor/tab-batch-close';
import { EditorHeader } from '@/panels/Editor/EditorHeader';
import { SharedTab } from '@/shell/motion/SharedTab';
import { closePanelsInOrder, wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import { __resetTerminalPanelHandlesForTest, registerTerminalPanelHandles } from '@/panels/Terminal/terminal-panel-handles';
import { useEditorStore, type EditorTab } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { setLocale } from '@/i18n';

const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'));
// 名称(不含右侧键位:shortcut 槽 aria-hidden,不计入可访问名称)
const labelOf = (el: HTMLElement): string => el.querySelector('.wm-menu-item__content')?.textContent ?? '';
const labels = (): string[] => items().map(labelOf);
const item = (label: string): HTMLElement => items().find((el) => labelOf(el) === label)!;
/** 菜单项在菜单关闭、焦点还原后才执行(Radix 在 setTimeout 里还原,见 TabContextMenu)。 */
const afterMenuClose = () => act(() => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => setLocale('en'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('关闭目标集合(按 tab 顺序)', () => {
  const tabs = [{ id: 'a' }, { id: 'b', dirty: true }, { id: 'c' }, { id: 'd' }];
  it('关闭 / 关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭', () => {
    expect(tabCloseTargets(tabs, 'b', 'close')).toEqual(['b']);
    expect(tabCloseTargets(tabs, 'b', 'others')).toEqual(['a', 'c', 'd']);
    expect(tabCloseTargets(tabs, 'b', 'right')).toEqual(['c', 'd']);
    expect(tabCloseTargets(tabs, 'd', 'right')).toEqual([]);
    expect(tabCloseTargets(tabs, 'c', 'saved')).toEqual(['a', 'c', 'd']);
    expect(tabCloseTargets(tabs, 'a', 'all')).toEqual(['a', 'b', 'c', 'd']);
  });
  it('目标 tab 已不在列表 → 空', () => {
    expect(tabCloseTargets(tabs, 'x', 'all')).toEqual([]);
  });
});

describe('编辑器批量关闭:逐个确认脏 tab,全部确认完才关闭', () => {
  const tabs = [
    { id: 'a', filePath: '/w/a.ts', dirty: false },
    { id: 'b', filePath: '/w/b.ts', dirty: true },
    { id: 'c', filePath: '/w/c.ts', dirty: true },
  ];
  it('按顺序先确认第一个脏 tab,进度里只剩它之后的', () => {
    const step = nextBatchCloseStep(tabs, { rest: ['a', 'b', 'c'], closeIds: ['a', 'b', 'c'] });
    expect(step).toEqual({
      kind: 'confirm',
      tab: { id: 'b', filePath: '/w/b.ts', dirty: true },
      batch: { rest: ['c'], closeIds: ['a', 'b', 'c'] },
    });
    if (step.kind !== 'confirm') throw new Error('expected confirm');
    const next = nextBatchCloseStep(tabs, step.batch);
    expect(next.kind === 'confirm' && next.tab.id).toBe('c');
  });
  it('没有待确认的脏 tab → 关闭全部仍存在的目标(含已选「不保存」的脏 tab)', () => {
    expect(nextBatchCloseStep(tabs, { rest: [], closeIds: ['a', 'b', 'gone'], discard: ['b'] })).toEqual({
      kind: 'close',
      ids: ['a', 'b'],
    });
  });
  it('关闭前仍脏而没同意丢弃的(确认框开着时才变脏、已被跳过)→ 确认它,不随批关掉', () => {
    const step = nextBatchCloseStep(tabs, { rest: [], closeIds: ['a', 'b', 'gone'] });
    expect(step.kind === 'confirm' && step.tab.id).toBe('b');
  });
  it('全是干净 tab → 直接关闭,不确认', () => {
    expect(nextBatchCloseStep(tabs, { rest: ['a'], closeIds: ['a'] })).toEqual({ kind: 'close', ids: ['a'] });
  });
});

// ── 编辑器文件 tab ───────────────────────────────────────────────────────────

function editorTab(id: string, dirty = false): EditorTab {
  return { id, filePath: id, content: '', originalContent: dirty ? 'x' : '', dirty };
}

function renderEditorHeader(onCloseTabsRequest?: (ids: readonly string[]) => void) {
  useEditorStore.setState({
    tabs: [editorTab('/w/a.ts'), editorTab('/w/src/b.ts', true), editorTab('/w/c.ts')],
    activeTabId: '/w/a.ts',
    mode: 'edit',
  });
  useWorkspaceStore.setState({ root: '/w' });
  return render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={onCloseTabsRequest} />);
}

const editorTabEl = (name: string): HTMLElement =>
  Array.from(document.querySelectorAll<HTMLElement>('[role=tab]')).find((el) => el.textContent?.startsWith(name))!;

describe('编辑器文件 tab 右键菜单', () => {
  it('右键 → VSCode 同序菜单项(关闭类 + 复制路径 / 相对路径 + 在 Finder 中显示 / 在资源管理器视图中显示 + 固定 + 向右 / 向下拆分 + 移到上一组 / 下一组)', () => {
    renderEditorHeader(vi.fn());
    fireEvent.contextMenu(editorTabEl('b.ts'));
    expect(labels()).toEqual([
      'Close',
      'Close Others',
      'Close to the Right',
      'Close Saved',
      'Close All',
      'Copy Path',
      'Copy Relative Path',
      'Reveal in Finder',
      'Reveal in Explorer View',
      'Pin',
      'Split Right',
      'Split Down',
      'Move into Previous Group',
      'Move into Next Group',
    ]);
    for (const el of items()) expect(el.classList.contains('wm-menu-item')).toBe(true);
  });

  // 「复制路径」起的项与分隔线
  const seqFromCopyPath = (name: string): string[] => {
    useEditorStore.setState({ tabs: [editorTab('/w/a.ts'), editorTab(`/w/${name}`)], activeTabId: '/w/a.ts', mode: 'edit' });
    useWorkspaceStore.setState({ root: '/w' });
    render(<EditorHeader onCloseRequest={vi.fn()} onCloseTabsRequest={vi.fn()} />);
    fireEvent.contextMenu(editorTabEl(name));
    const seq = Array.from(document.querySelector('[role=menu]')!.querySelectorAll<HTMLElement>('[role=menuitem], [role=separator]')).map(
      (el) => (el.getAttribute('role') === 'separator' ? '─' : labelOf(el)),
    );
    return seq.slice(seq.indexOf('Copy Path'));
  };
  const tail = ['─', 'Reveal in Finder', 'Reveal in Explorer View', '─', 'Pin', '─', 'Split Right', 'Split Down', 'Move into Previous Group', 'Move into Next Group'];

  it('svg tab:「以源文本重新打开」在复制路径组之后、在 Finder 中显示之前,自成一组(VSCode EditorTitleContext 1_open)', () => {
    expect(seqFromCopyPath('logo.svg')).toEqual(['Copy Path', 'Copy Relative Path', '─', 'Reopen as Source Text', ...tail]);
  });

  it('Markdown tab:「查找文件引用」无菜单组 → 排在最后、自成一组(VSCode 无 group 的菜单项排在最后)', () => {
    expect(seqFromCopyPath('n.md')).toEqual(['Copy Path', 'Copy Relative Path', ...tail, '─', 'Find File References']);
  });

  it.each([
    ['Close', ['/w/src/b.ts']],
    ['Close Others', ['/w/a.ts', '/w/c.ts']],
    ['Close to the Right', ['/w/c.ts']],
    ['Close Saved', ['/w/a.ts', '/w/c.ts']],
    ['Close All', ['/w/a.ts', '/w/src/b.ts', '/w/c.ts']],
  ])('%s → 按 tab 顺序请求关闭对应 tab', async (label, ids) => {
    const onCloseTabsRequest = vi.fn();
    renderEditorHeader(onCloseTabsRequest);
    fireEvent.contextMenu(editorTabEl('b.ts'));
    fireEvent.click(item(label));
    await afterMenuClose();
    expect(onCloseTabsRequest).toHaveBeenCalledWith(ids);
  });

  it('最右 tab:「关闭右侧」禁用;复制路径 / 相对路径 / 在 Finder 中显示', async () => {
    renderEditorHeader(vi.fn());
    fireEvent.contextMenu(editorTabEl('c.ts'));
    expect(item('Close to the Right').hasAttribute('disabled')).toBe(true);
    fireEvent.click(item('Copy Path'));
    await afterMenuClose();
    fireEvent.contextMenu(editorTabEl('b.ts'));
    fireEvent.click(item('Copy Relative Path'));
    await afterMenuClose();
    fireEvent.contextMenu(editorTabEl('b.ts'));
    fireEvent.click(item('Reveal in Finder'));
    await afterMenuClose();
    await act(async () => {});
    expect(h.writeText.mock.calls.map((c) => c[0])).toEqual(['/w/c.ts', 'src/b.ts']);
    expect(h.reveal).toHaveBeenCalledWith('/w/src/b.ts');
  });

  it('「在资源管理器视图中显示」:显示侧栏并请求文件树定位到该 tab 的文件(VSCode EditorTitleContext revealInExplorer)', async () => {
    const { onExplorerRequest } = await import('@/panels/Explorer/explorer-requests');
    const { useLayoutUiStore } = await import('@/stores/layout-ui.store');
    useLayoutUiStore.setState({ sidebarOpen: false });
    const requests: unknown[] = [];
    const off = onExplorerRequest((r) => {
      requests.push(r);
      return true;
    });
    try {
      renderEditorHeader(vi.fn());
      fireEvent.contextMenu(editorTabEl('b.ts'));
      fireEvent.click(item('Reveal in Explorer View'));
      await afterMenuClose();
      expect(requests).toEqual([{ kind: 'reveal', path: '/w/src/b.ts' }]);
      expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    } finally {
      off();
    }
  });

  it('工作区外的文件:没有「在资源管理器视图中显示」', () => {
    renderEditorHeader(vi.fn());
    useWorkspaceStore.setState({ root: '/other' });
    fireEvent.contextMenu(editorTabEl('b.ts'));
    expect(labels()).toContain('Reveal in Finder');
    expect(labels()).not.toContain('Reveal in Explorer View');
  });

  it('键盘:tab 聚焦时 Shift+F10 / 菜单键打开菜单', () => {
    renderEditorHeader(vi.fn());
    fireEvent.keyDown(editorTabEl('a.ts'), { key: 'F10', shiftKey: true });
    expect(labels()).toContain('Close All');
    cleanup();
    renderEditorHeader(vi.fn());
    fireEvent.keyDown(editorTabEl('a.ts'), { key: 'ContextMenu' });
    expect(labels()).toContain('Close All');
  });

  it('未提供批量关闭回调 → 无右键菜单', () => {
    renderEditorHeader(undefined);
    fireEvent.contextMenu(editorTabEl('a.ts'));
    expect(items()).toHaveLength(0);
  });
});

// ── dock 面板 tab ────────────────────────────────────────────────────────────

interface FakePanel {
  id: string;
  api: { id: string; close: ReturnType<typeof vi.fn> };
}

function renderDockTab(targetId: string, ids: readonly string[], activeId?: string) {
  const panels: FakePanel[] = ids.map((id) => ({ id, api: { id, close: vi.fn() } }));
  const api = {
    id: targetId,
    title: targetId,
    isActive: true,
    isVisible: true,
    group: { id: 'g1', api: { isMaximized: () => false }, panels, activePanel: panels.find((p) => p.id === activeId) },
    close: panels.find((p) => p.id === targetId)!.api.close,
    setActive: vi.fn(),
    onDidActiveChange: () => ({ dispose: vi.fn() }),
    onDidTitleChange: () => ({ dispose: vi.fn() }),
    onDidVisibilityChange: () => ({ dispose: () => {} }),
    onDidGroupChange: () => ({ dispose: vi.fn() }),
  };
  const props = {
    api,
    containerApi: { onDidMaximizedGroupChange: () => ({ dispose: vi.fn() }), exitMaximizedGroup: vi.fn() },
    params: {},
  } as unknown as Parameters<typeof SharedTab>[0];
  const r = render(<SharedTab {...props} />);
  return { panels, tab: r.getByRole('tab') };
}

describe('dock 面板 tab 右键菜单', () => {
  it('右键 → 关闭 / 关闭其他 / 关闭右侧 / 全部关闭(无「关闭已保存」)', () => {
    const { tab } = renderDockTab('t2', ['t1', 't2', 't3']);
    fireEvent.contextMenu(tab);
    expect(labels()).toEqual(['Close', 'Close Others', 'Close to the Right', 'Close All']);
  });

  it('关闭类四项同组,之间没有分隔线(VSCode EditorTitleContext 1_close 组)', () => {
    const { tab } = renderDockTab('t2', ['t1', 't2', 't3']);
    fireEvent.contextMenu(tab);
    const seq = Array.from(document.querySelector('[role=menu]')!.querySelectorAll<HTMLElement>('[role=menuitem], [role=separator]')).map(
      (el) => (el.getAttribute('role') === 'separator' ? '─' : labelOf(el)),
    );
    const closeAll = seq.indexOf('Close All');
    expect(seq.slice(0, closeAll + 1)).toEqual(['Close', 'Close Others', 'Close to the Right', 'Close All']);
  });

  it('关闭其他 → 依次关闭其余面板,不关自己', async () => {
    const { tab, panels } = renderDockTab('t2', ['t1', 't2', 't3']);
    fireEvent.contextMenu(tab);
    fireEvent.click(item('Close Others'));
    await afterMenuClose();
    expect(panels.map((p) => p.api.close.mock.calls.length)).toEqual([1, 0, 1]);
  });

  it('关闭类项在菜单关闭、焦点回到 tab 后才执行(关闭确认框拿到焦点,见 tab-context-menu-focus)', async () => {
    const { tab, panels } = renderDockTab('t2', ['t1', 't2', 't3']);
    let focusAtClose: Element | null = null;
    panels[0]!.api.close.mockImplementation(() => {
      focusAtClose = document.activeElement;
    });
    tab.focus();
    fireEvent.contextMenu(tab);
    item('Close Others').focus();
    fireEvent.click(item('Close Others'));
    expect(panels[0]!.api.close).not.toHaveBeenCalled(); // 菜单还没关完
    await afterMenuClose();
    await act(async () => {});
    expect(panels[0]!.api.close).toHaveBeenCalledTimes(1);
    expect(focusAtClose).toBe(tab);
  });

  // VSCode editorTabsControl onTabContextMenu `onHide: () => this.groupsView.activeGroup.focus()`:右键按下把焦点移到了 tab 上,
  // 菜单关闭后焦点回组的活动面板内容(此前还原到被右键的 tab,之后键入落在 tab 上)。
  it('右键非活动 tab 后 Esc → 焦点回本组活动面板(终端走其 focus 句柄),不留在 tab 上', async () => {
    const focus = vi.fn();
    registerTerminalPanelHandles('t1', { focus, openSearch: vi.fn(), clear: vi.fn(), scroll: vi.fn(), clipboard: vi.fn(), readText: vi.fn(() => ''), readViewport: vi.fn(() => null) });
    try {
      const { tab } = renderDockTab('t2', ['t1', 't2'], 't1');
      tab.focus();
      fireEvent.contextMenu(tab);
      item('Close').focus();
      fireEvent.keyDown(item('Close'), { key: 'Escape' });
      await afterMenuClose();
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      __resetTerminalPanelHandlesForTest();
    }
  });

  // macOS ⌃+单击 tab 不移焦(按下被取消,见 shared-tab):打开前焦点不在 tab 上 → 关闭后回原处,不改去组的活动面板。
  it('打开菜单时焦点不在 tab 上(macOS ⌃+单击)→ Esc 后焦点回原处', async () => {
    const focus = vi.fn();
    registerTerminalPanelHandles('t1', { focus, openSearch: vi.fn(), clear: vi.fn(), scroll: vi.fn(), clipboard: vi.fn(), readText: vi.fn(() => ''), readViewport: vi.fn(() => null) });
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      const { tab } = renderDockTab('t2', ['t1', 't2'], 't1');
      outside.focus();
      fireEvent.contextMenu(tab);
      item('Close').focus();
      fireEvent.keyDown(item('Close'), { key: 'Escape' });
      await afterMenuClose();
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
      __resetTerminalPanelHandlesForTest();
    }
  });

  it('单个面板:「关闭其他」「关闭右侧」禁用;Shift+F10 打开菜单', () => {
    const { tab } = renderDockTab('t1', ['t1']);
    fireEvent.keyDown(tab, { key: 'F10', shiftKey: true });
    expect(item('Close Others').hasAttribute('disabled')).toBe(true);
    expect(item('Close to the Right').hasAttribute('disabled')).toBe(true);
  });

  // VSCode closeEditors:先问完所有确认,全部放行后统一关闭;任一否决 → 整批不动(含已放行的)。
  // closing-store 跨用例保留已关闭的 id(真机由 PanelMount 清):每个用例用独立前缀的 id。
  let run = 0;
  function guardedPanels(names: readonly string[], asking: string) {
    run += 1;
    const ids = names.map((n) => `${n}${run}`);
    const askingId = `${asking}${run}`;
    let answer: (ok: boolean) => void = () => {};
    const closed: string[] = [];
    const guard = vi.fn((p: { api: { id: string } }) =>
      p.api.id === askingId ? new Promise<boolean>((resolve) => (answer = resolve)) : true,
    );
    const panels = ids.map((id) => {
      const panel = { api: { id, close: () => closed.push(id.slice(0, 1)) }, group: undefined } as never;
      wrapPanelClose(panel, guard);
      return panel;
    });
    return { panels, closed, guard, answer: (ok: boolean) => answer(ok) };
  }

  it('批量关闭遇关闭确认:答复前一个都不关、后面的不先问;取消 → 整批不关(含前面已放行的)', async () => {
    const { panels, closed, guard, answer } = guardedPanels(['a', 'b', 'c'], 'b');
    vi.useFakeTimers();
    try {
      const done = closePanelsInOrder(panels);
      await vi.advanceTimersByTimeAsync(1000);
      expect(closed).toEqual([]); // a 已放行但不先关;b 在等确认
      expect(guard.mock.calls.map((c) => c[0].api.id.slice(0, 1))).toEqual(['a', 'b']); // c 尚未问
      answer(false);
      await done;
      await vi.advanceTimersByTimeAsync(1000);
      expect(closed).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('批量关闭全部放行 → 按序统一关闭,关闭时不再重复确认', async () => {
    const { panels, closed, guard, answer } = guardedPanels(['a', 'b', 'c'], 'b');
    vi.useFakeTimers();
    try {
      const done = closePanelsInOrder(panels);
      await vi.advanceTimersByTimeAsync(0);
      answer(true);
      await done;
      await vi.advanceTimersByTimeAsync(1000);
      expect(closed).toEqual(['a', 'b', 'c']);
      expect(guard).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('单个关闭不受影响:有确认的面板 api.close() 照常先问、放行后关闭', async () => {
    const { panels, closed, guard, answer } = guardedPanels(['b'], 'b');
    vi.useFakeTimers();
    try {
      (panels[0] as unknown as { api: { close: () => void } }).api.close();
      expect(guard).toHaveBeenCalledTimes(1);
      answer(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(closed).toEqual(['b']);
    } finally {
      vi.useRealTimers();
    }
  });
});
