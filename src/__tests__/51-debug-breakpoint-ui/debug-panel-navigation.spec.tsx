// @vitest-environment jsdom
// Debug 面板交互(对齐 VSCode):点栈帧 / 断点打开源码并定位到行;变量值悬停看全文;对象变量可展开(树、键盘);
// 进入变量页自动加载第一个作用域。见同目录 README。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  openFile: vi.fn(),
  notifyError: vi.fn(),
  getVariables: vi.fn(),
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    debug: {
      onEvent: vi.fn(() => () => undefined),
      subscribe: vi.fn(async () => ({ ok: true, data: { sessions: [] } })),
      getStack: vi.fn(),
      getVariables: h.getVariables,
    },
  },
}));
// commands:调试工具栏按钮的键位提示读命令注册表(此处为空表)。
// 打开源码走宿主「打开并定位」openFileInEditor(失败保留宿主错误码,好弹编码选择器;见 editor-text-encoding)
vi.mock('@/plugins/co-app', () => ({
  coApp: {
    commands: { getAll: () => [], get: () => undefined, subscribe: () => () => undefined },
  },
  openFileInEditor: h.openFile,
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError } }));

import { DebugPanel, resetDebugPanelViewForTest } from '../../panels/Debug/DebugPanel';
import { RUNNING_ANNOUNCE_DELAY_MS, startDebugStatusAnnouncer } from '../../panels/Debug/debug-status-announcer';
import { prepareAnnouncer, resetAnnouncerForTests } from '../../lib/announce';
import { resetDebugStoreForTest, useDebugStore } from '../../stores/debug.store';
import { setLocale } from '../../i18n';
import { useEncodingPickerStore } from '../../plugins/editor-encoding/store';
import { acceptEncodingPick } from '../../plugins/editor-encoding/encoding-actions';

const page = (variables: Array<{ name: string; value: string; variables_reference?: number }>) => ({
  ok: true,
  data: { variables, truncated: false },
});

function seedStoppedSession(): void {
  useDebugStore.setState({
    activeSessionId: 's1',
    sessions: new Map([
      [
        's1',
        {
          id: 's1',
          breakpoints: [{ file: '/repo/b.ts', line: 3, verified: true }],
          frames: [
            { id: 7, name: 'inner', source_path: '/repo/a.ts', line: 14 },
            { id: 8, name: 'outer', source_path: '/repo/c.ts', line: 40 },
          ],
          scopes: [
            { name: 'Local', variables_reference: 44, expensive: false },
            { name: 'Global', variables_reference: 45, expensive: true },
          ],
          variableRefs: new Map(),
          stopped: { reason: 'breakpoint', stopSeq: 1, file: '/repo/a.ts', line: 14 },
          lastStoppedOrder: 1,
        },
      ],
    ]),
  });
}

beforeEach(() => {
  setLocale('en');
  h.openFile.mockReset();
  h.openFile.mockResolvedValue({ ok: true, lineApplied: true });
  h.notifyError.mockReset();
  h.getVariables.mockReset();
  h.getVariables.mockImplementation(async ({ variablesReference }: { variablesReference: number }) => {
    if (variablesReference === 44) {
      return page([
        { name: 'sum', value: '21', variables_reference: 0 },
        { name: 'obj', value: '{a: 1, b: {…}}', variables_reference: 50 },
        { name: 'other', value: 'x', variables_reference: 0 },
      ]);
    }
    if (variablesReference === 50) {
      return page([
        { name: 'a', value: '1', variables_reference: 0 },
        { name: 'b', value: '{…}', variables_reference: 51 },
      ]);
    }
    return page([]);
  });
  seedStoppedSession();
});

afterEach(() => {
  cleanup();
  resetDebugStoreForTest();
  resetDebugPanelViewForTest();
});

describe('点栈帧 / 断点 → 打开源码并定位到行', () => {
  it('点栈帧 → editor.openFile(source_path, { line })', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('button', { name: /outer/ }));
    await waitFor(() => expect(h.openFile).toHaveBeenCalledWith('/repo/c.ts', { line: 40 }, { preview: false }, { clampToDocument: true }));
  });

  it('点断点 → editor.openFile(file, { line })', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Breakpoints' }));
    fireEvent.click(screen.getByRole('button', { name: /b\.ts:3/ }));
    await waitFor(() => expect(h.openFile).toHaveBeenCalledWith('/repo/b.ts', { line: 3 }, { preview: false }, { clampToDocument: true }));
  });

  // 第 281 轮 B 组:VSCode ResourceNavigator 单击 preserveFocus + 非 pinned(预览),双击 / Enter 聚焦 + pinned;空格
  //(list.toggleExpand → selectElement(retainCurrentFocus))同单击。
  it('单击 / 空格 → 预览打开、焦点留在调试视图;双击的第二下 / Enter(键盘激活)→ 常驻打开并聚焦编辑器', async () => {
    render(<DebugPanel />);
    const frame = screen.getByRole('button', { name: /outer/ });
    const preview = ['/repo/c.ts', { line: 40 }, { preview: true }, { preserveFocus: true, clampToDocument: true }];
    fireEvent.click(frame, { detail: 1 });
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(1));
    expect(h.openFile.mock.calls[0]).toEqual(preview);
    fireEvent.click(frame, { detail: 2 });
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(2));
    // 常驻:已以预览开着的 tab 转为常驻(preview: false);焦点进编辑器(不带 preserveFocus)
    expect(h.openFile.mock.calls[1]).toEqual(['/repo/c.ts', { line: 40 }, { preview: false }, { clampToDocument: true }]);
    // 空格:拦下按钮原生激活(不再触发一次 click),按预览打开
    const space = fireEvent.keyDown(frame, { key: ' ' });
    expect(space).toBe(false);
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(3));
    expect(h.openFile.mock.calls[2]).toEqual(preview);

    fireEvent.click(screen.getByRole('tab', { name: 'Breakpoints' }));
    const breakpoint = screen.getByRole('button', { name: /b\.ts:3/ });
    fireEvent.click(breakpoint, { detail: 1 });
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(4));
    expect(h.openFile.mock.calls[3]).toEqual(['/repo/b.ts', { line: 3 }, { preview: true }, { preserveFocus: true, clampToDocument: true }]);
    fireEvent.click(breakpoint, { detail: 0 });
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(5));
    expect(h.openFile.mock.calls[4]).toEqual(['/repo/b.ts', { line: 3 }, { preview: false }, { clampToDocument: true }]);
  });

  it('打开失败(ok:false)→ 提示,不静默', async () => {
    h.openFile.mockResolvedValueOnce({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('button', { name: /inner/ }));
    await waitFor(() => expect(h.notifyError).toHaveBeenCalledTimes(1));
    expect(h.notifyError.mock.calls[0]![1]).toMatchObject({ code: 'FS_NOT_FOUND' });
  });

  it('源码不是 UTF-8 → 编码选择器;选定后按该编码重开同一行,焦点意图不变(BDD: editor-text-encoding)', async () => {
    h.openFile.mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' });
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('button', { name: /outer/ }));
    await waitFor(() => expect(useEncodingPickerStore.getState().request).toMatchObject({ kind: 'open', name: 'c.ts' }));
    acceptEncodingPick(useEncodingPickerStore.getState().request!, 'gbk');
    await waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(2));
    expect(h.openFile.mock.calls[1]).toEqual([
      '/repo/c.ts',
      { line: 40 },
      { preview: false, encoding: 'gbk' },
      { clampToDocument: true, focusIntent: expect.objectContaining({ focus: expect.any(Function) }) },
    ]);
    expect(h.notifyError).not.toHaveBeenCalled();
    useEncodingPickerStore.getState().close();
  });

  // DAP 行号未知时 line = 0:落在第 1 行(夹取沿用「转到行」,≤ 0 从文末倒数 —— 此前跳到末行)
  it('有源码但行号为 0 的栈帧 → 打开到第 1 行', async () => {
    useDebugStore.setState((s) => {
      const cur = s.sessions.get('s1')!;
      return { sessions: new Map([['s1', { ...cur, frames: [{ id: 9, name: 'zeroline', source_path: '/repo/c.ts', line: 0 }] }]]) };
    });
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('button', { name: /zeroline/ }));
    await waitFor(() => expect(h.openFile).toHaveBeenCalledWith('/repo/c.ts', { line: 1 }, { preview: false }, { clampToDocument: true }));
  });

  it('栈帧无源码路径 → 不可点(不调用 openFile)', () => {
    useDebugStore.setState((s) => {
      const cur = s.sessions.get('s1')!;
      return {
        sessions: new Map([['s1', { ...cur, frames: [{ id: 9, name: 'native', line: 0 }] }]]),
      };
    });
    render(<DebugPanel />);
    // 不可打开的帧是非交互元素(不是禁用按钮,见 debug-panel.spec「打不开的帧不是按钮」)
    expect(screen.queryByRole('button', { name: /native/ })).toBeNull();
    const row = screen.getByText('native').closest<HTMLElement>('[data-deemphasized]')!;
    fireEvent.click(row);
    expect(h.openFile).not.toHaveBeenCalled();
  });
});

describe('源码跳转 · 非绝对路径', () => {
  beforeEach(seedStoppedSession);
  it('适配器给的非绝对伪路径(如 node 内部模块)→ 不可点,不弹 INVALID_PATH', () => {
    useDebugStore.setState((s) => {
      const cur = s.sessions.get('s1')!;
      return {
        sessions: new Map([['s1', { ...cur, frames: [{ id: 9, name: 'internal', source_path: 'node:internal/timers', line: 3 }] }]]),
      };
    });
    render(<DebugPanel />);
    expect(screen.queryByRole('button', { name: /internal/ })).toBeNull();
    fireEvent.click(screen.getByText('internal').closest<HTMLElement>('[data-deemphasized]')!);
    expect(h.openFile).not.toHaveBeenCalled();
  });
});

describe('变量页', () => {
  it('进入变量页自动加载第一个作用域(不必点「加载」),其余作用域仍可手动加载', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await waitFor(() => expect(screen.getByText('sum')).toBeTruthy());
    expect(h.getVariables).toHaveBeenCalledTimes(1);
    expect(h.getVariables).toHaveBeenCalledWith({ sessionId: 's1', variablesReference: 44 });
    expect(screen.getByRole('button', { name: 'Load Global' })).toBeTruthy();
  });

  it('变量值悬停可看全文(title)', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await waitFor(() => expect(screen.getByText('{a: 1, b: {…}}')).toBeTruthy());
    expect(screen.getByText('{a: 1, b: {…}}').getAttribute('title')).toBe('{a: 1, b: {…}}');
  });

  it('对象变量是可展开的树节点:点击展开加载子变量,再点收起', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const tree = await screen.findByRole('tree', { name: 'Local' });
    expect(tree).toBeTruthy();
    // 深层缩进撑宽的行横向裁掉,不撑出面板横向滚动(VSCode horizontalScrolling 默认 false;第 245 轮)
    expect(tree.className.split(' ')).toContain('overflow-x-clip');
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    expect(obj.getAttribute('aria-expanded')).toBe('false');
    // 标量变量不是可展开节点
    expect(screen.getByRole('treeitem', { name: /sum/ }).hasAttribute('aria-expanded')).toBe(false);

    fireEvent.click(obj);
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /^a/ })).toBeTruthy());
    expect(h.getVariables).toHaveBeenCalledWith({ sessionId: 's1', variablesReference: 50 });
    expect(obj.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('treeitem', { name: /^a/ }).getAttribute('aria-level')).toBe('2');

    fireEvent.click(obj);
    expect(obj.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('treeitem', { name: /^a/ })).toBeNull();
  });

  it('键盘:方向键移动焦点,→ / Enter 展开,← 收起或回到父节点', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const sum = await screen.findByRole('treeitem', { name: /sum/ });
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    sum.focus();

    fireEvent.keyDown(sum, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(obj);

    fireEvent.keyDown(obj, { key: 'ArrowRight' });
    await waitFor(() => expect(obj.getAttribute('aria-expanded')).toBe('true'));
    const childA = await screen.findByRole('treeitem', { name: /^a/ });

    // 已展开再按 → 进入第一个子节点
    fireEvent.keyDown(obj, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(childA);

    // 子节点按 ← 回到父节点
    fireEvent.keyDown(childA, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(obj);

    // 父节点按 ← 收起
    fireEvent.keyDown(obj, { key: 'ArrowLeft' });
    expect(obj.getAttribute('aria-expanded')).toBe('false');

    fireEvent.keyDown(obj, { key: 'Enter' });
    await waitFor(() => expect(obj.getAttribute('aria-expanded')).toBe('true'));

    fireEvent.keyDown(obj, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(sum);
  });

  // 第 233 轮 B 组:带 ⌘ / Ctrl / Alt 的方向键不归树 —— 不移焦、不展开、不截住(冒泡给全局绑定,如 ⌥⌘← / ⌥⌘→ 切编辑器)
  it('键盘:⌥⌘← / ⌥⌘→ / Ctrl+↓ / ⌥End 不处理、不 preventDefault、照常冒泡', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await screen.findByRole('treeitem', { name: /sum/ });
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    obj.focus();
    const bubbled: string[] = [];
    const onDoc = (e: KeyboardEvent) => bubbled.push(e.key);
    document.addEventListener('keydown', onDoc);
    try {
      for (const init of [
        { key: 'ArrowRight', metaKey: true, altKey: true },
        { key: 'ArrowLeft', metaKey: true, altKey: true },
        { key: 'ArrowUp', ctrlKey: true },
        { key: 'End', altKey: true },
      ]) {
        expect(fireEvent.keyDown(obj, init)).toBe(true);
      }
    } finally {
      document.removeEventListener('keydown', onDoc);
    }
    expect(bubbled).toEqual(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'End']);
    expect(document.activeElement).toBe(obj);
    expect(obj.getAttribute('aria-expanded')).toBe('false');
  });

  // 第 197 轮 B6:VSCode list.focusFirst / focusLast(Home / End)、list.toggleExpand(Space;不可展开项也截住,不滚动面板)
  it('键盘:Home / End 到首 / 末可见节点;空格切换展开并阻止默认滚动', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const sum = await screen.findByRole('treeitem', { name: /sum/ });
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    obj.focus();

    expect(fireEvent.keyDown(obj, { key: ' ' })).toBe(false); // preventDefault
    await waitFor(() => expect(obj.getAttribute('aria-expanded')).toBe('true'));
    await screen.findByRole('treeitem', { name: /^a/ });
    const items = within(screen.getByRole('tree', { name: 'Local' })).getAllByRole('treeitem');

    fireEvent.keyDown(obj, { key: 'End' });
    expect(document.activeElement).toBe(items.at(-1));
    fireEvent.keyDown(items.at(-1)!, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(obj, { key: ' ' });
    expect(obj.getAttribute('aria-expanded')).toBe('false');
    expect(fireEvent.keyDown(sum, { key: ' ' })).toBe(false); // 标量:不展开,仍不滚动
    expect(sum.hasAttribute('aria-expanded')).toBe(false);
  });
});

// APG Tree View / VSCode 变量视图:roving tabindex —— 整棵树只有一个 tabindex=0,跟随焦点;Tab 离开再回来回到
// 上次的节点。收起父节点时其内的焦点记忆回到该父节点。
describe('变量树 · roving tabindex', () => {
  const tabbables = () =>
    screen.getAllByRole('treeitem').filter((el) => el.getAttribute('tabindex') === '0');

  it('初始只有第一个节点可 Tab 到;↓ 移动后 tabindex=0 跟到焦点节点', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const sum = await screen.findByRole('treeitem', { name: /sum/ });
    expect(tabbables()).toEqual([sum]);
    sum.focus();
    fireEvent.keyDown(sum, { key: 'ArrowDown' });
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    fireEvent.keyDown(obj, { key: 'ArrowDown' });
    const other = screen.getByRole('treeitem', { name: /other/ });
    expect(document.activeElement).toBe(other);
    expect(tabbables()).toEqual([other]);
  });

  it('焦点在子节点时收起父节点(点击)→ 父节点成为唯一可 Tab 到的节点', async () => {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    const childA = await screen.findByRole('treeitem', { name: /^a/ });
    act(() => childA.focus());
    expect(tabbables()).toEqual([childA]);
    fireEvent.click(obj);
    expect(tabbables()).toEqual([obj]);
  });
});

// 第 245 轮 B 组:键盘移动焦点后只做最小 reveal(VSCode list.reveal:出视口贴边、可见不滚),且只按节点自身那一行算
//(不含展开的子节点)。此前原生 focus 滚动:完全不可见就居中、节点(含子节点)比视口高时不滚。
// 布局桩:可见节点的行逐行 20px,视口 40px(两行);展开节点的整个 treeitem 高度 = 自身行 + 子节点行。
describe('变量树 · 键盘移动后的最小 reveal', () => {
  const ROW = 20;
  let viewport: HTMLElement;
  const rowsOf = () => within(screen.getByRole('tree', { name: 'Local' })).getAllByRole('treeitem');
  const rowTop = (item: HTMLElement) => rowsOf().indexOf(item) * ROW - viewport.scrollTop;

  async function renderTree(): Promise<void> {
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await screen.findByRole('treeitem', { name: /sum/ });
    viewport = screen.getByRole('tree', { name: 'Local' }).closest<HTMLElement>('.wm-scroll-area')!;
    viewport.style.overflowY = 'auto';
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 2 * ROW });
    Object.defineProperty(viewport, 'scrollHeight', { configurable: true, value: 1000 });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === viewport) return new DOMRect(0, 0, 300, 2 * ROW);
      const item = this.getAttribute('role') === 'treeitem' ? this : (this.parentElement as HTMLElement);
      if (item?.getAttribute('role') !== 'treeitem') return new DOMRect(0, 0, 0, 0);
      const top = rowTop(item);
      // 整个 treeitem 含展开的子节点
      const height = this === item ? (1 + item.querySelectorAll('[role="treeitem"]').length) * ROW : ROW;
      return new DOMRect(0, top, 300, height);
    });
  }
  afterEach(() => vi.restoreAllMocks());

  it('↓ 越过下沿 → 只滚一行(行底贴下沿);↑ 到已可见节点不滚;↑ 越过上沿 → 行顶贴上沿', async () => {
    await renderTree();
    const [sum, obj, other] = rowsOf() as [HTMLElement, HTMLElement, HTMLElement];
    act(() => sum.focus());
    fireEvent.keyDown(sum, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(obj);
    expect(viewport.scrollTop).toBe(0);
    fireEvent.keyDown(obj, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(other);
    expect(viewport.scrollTop).toBe(ROW);
    fireEvent.keyDown(other, { key: 'ArrowUp' });
    expect(viewport.scrollTop).toBe(ROW);
    fireEvent.keyDown(obj, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(sum);
    expect(viewport.scrollTop).toBe(0);
  });

  it('只按节点自身那一行:↓ 到展开后(含子节点)比视口高的节点,行已可见 → 不滚', async () => {
    await renderTree();
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    await screen.findByRole('treeitem', { name: /^b/ });
    const sum = screen.getByRole('treeitem', { name: /sum/ });
    act(() => sum.focus());
    fireEvent.keyDown(sum, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(obj);
    expect(viewport.scrollTop).toBe(0);
  });

  it('← 回到父节点 / Home / End / → 进入子节点:焦点不触发原生滚动,目标行出视口时最小滚动到可见', async () => {
    await renderTree();
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');
    const obj = screen.getByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    const childB = await screen.findByRole('treeitem', { name: /^b/ });
    // 可见节点:sum 0 / obj 20 / a 40 / b 60 / other 80
    viewport.scrollTop = 60;
    act(() => childB.focus());
    focusSpy.mockClear();
    fireEvent.keyDown(childB, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(obj);
    expect(viewport.scrollTop).toBe(ROW);

    fireEvent.keyDown(obj, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /other/ }));
    expect(viewport.scrollTop).toBe(4 * ROW + ROW - 2 * ROW);

    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(viewport.scrollTop).toBe(0);

    viewport.scrollTop = 0;
    act(() => obj.focus());
    focusSpy.mockClear();
    fireEvent.keyDown(obj, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^a/ }));
    expect(viewport.scrollTop).toBe(ROW);
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });
});

// 第 301 轮 B 组:VSCode 变量 / 调用栈 / 断点是同屏窗格,切换、折叠再展开不动变量树。这里页签切换卸载非活动页、
// 面板收起 / 重开整个卸载 → 同一停内的展开状态、焦点记忆节点、滚动位置与当前页签记在面板外,重挂时恢复;新的一停照旧重置。
describe('变量树 · 切页签 / 面板重开保留视图状态', () => {
  const tabbables = () =>
    screen.getAllByRole('treeitem').filter((el) => el.getAttribute('tabindex') === '0');
  const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

  async function expandObjAndFocusChild(): Promise<HTMLElement> {
    tab('Variables');
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    const childA = await screen.findByRole('treeitem', { name: /^a/ });
    act(() => childA.focus());
    return childA;
  }

  it('切到调用栈再切回:对象仍展开(不重新取子变量)、焦点记忆仍在子节点、滚动位置恢复', async () => {
    render(<DebugPanel />);
    await expandObjAndFocusChild();
    const viewport = screen.getByRole('tree', { name: 'Local' }).closest<HTMLElement>('.wm-scroll-area')!;
    viewport.scrollTop = 30;
    fireEvent.scroll(viewport);
    const calls = h.getVariables.mock.calls.length;

    tab('Call Stack');
    expect(screen.queryByRole('tree')).toBeNull();
    tab('Variables');

    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    expect(obj.getAttribute('aria-expanded')).toBe('true');
    const childA = screen.getByRole('treeitem', { name: /^a/ });
    await waitFor(() => expect(tabbables()).toEqual([childA]));
    expect(h.getVariables.mock.calls.length).toBe(calls);
    expect(screen.getByRole('tree', { name: 'Local' }).closest<HTMLElement>('.wm-scroll-area')!.scrollTop).toBe(30);
  });

  it('调用栈的滚动位置不带到变量页(各页签各自记)', async () => {
    render(<DebugPanel />);
    const stackViewport = screen.getByRole('button', { name: /outer/ }).closest<HTMLElement>('.wm-scroll-area')!;
    stackViewport.scrollTop = 50;
    fireEvent.scroll(stackViewport);
    tab('Variables');
    const viewport = (await screen.findByRole('tree', { name: 'Local' })).closest<HTMLElement>('.wm-scroll-area')!;
    expect(viewport.scrollTop).toBe(0);
    tab('Call Stack');
    expect(screen.getByRole('button', { name: /outer/ }).closest<HTMLElement>('.wm-scroll-area')!.scrollTop).toBe(50);
  });

  it('面板收起 / 重开(卸载再挂载):回到原页签,展开与焦点记忆仍在', async () => {
    const first = render(<DebugPanel />);
    await expandObjAndFocusChild();
    first.unmount();

    render(<DebugPanel />);
    expect(screen.getByRole('tab', { name: 'Variables' }).getAttribute('aria-selected')).toBe('true');
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    expect(obj.getAttribute('aria-expanded')).toBe('true');
    const childA = screen.getByRole('treeitem', { name: /^a/ });
    await waitFor(() => expect(tabbables()).toEqual([childA]));
  });

  it('展开状态按作用域分开:Local 里展开的变量不让 Global 里同位置同名的变量展开', async () => {
    h.getVariables.mockImplementation(async ({ variablesReference }: { variablesReference: number }) => {
      if (variablesReference === 44) return page([{ name: 'obj', value: '{…}', variables_reference: 50 }]);
      if (variablesReference === 45) return page([{ name: 'obj', value: '{…}', variables_reference: 60 }]);
      return page([{ name: 'a', value: '1', variables_reference: 0 }]);
    });
    render(<DebugPanel />);
    tab('Variables');
    const local = await screen.findByRole('tree', { name: 'Local' });
    fireEvent.click(within(local).getByRole('treeitem', { name: /obj/ }));
    await within(local).findByRole('treeitem', { name: /^a/ });
    fireEvent.click(screen.getByRole('button', { name: 'Load Global' }));
    const global = await screen.findByRole('tree', { name: 'Global' });
    expect(within(global).getByRole('treeitem', { name: /obj/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('新的一停:展开状态与焦点记忆重置(variables_reference 跨停复用)', async () => {
    render(<DebugPanel />);
    await expandObjAndFocusChild();
    tab('Call Stack');
    act(() => {
      const s = useDebugStore.getState().sessions.get('s1')!;
      useDebugStore.setState({
        sessions: new Map([['s1', { ...s, variableRefs: new Map(), stopped: { ...s.stopped!, stopSeq: 2 } }]]),
      });
    });
    tab('Variables');
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    expect(obj.getAttribute('aria-expanded')).toBe('false');
    expect(tabbables()).toEqual([screen.getByRole('treeitem', { name: /sum/ })]);
  });
});

describe('变量树 · 加载中 / 加载更多', () => {
  it('展开尚未加载完的对象 → 该节点 aria-busy,加载完成后去掉', async () => {
    let release: () => void = () => undefined;
    h.getVariables.mockImplementation(async ({ variablesReference }: { variablesReference: number }) => {
      if (variablesReference === 44) return page([{ name: 'obj', value: '{…}', variables_reference: 50 }]);
      await new Promise<void>((res) => {
        release = res;
      });
      return page([{ name: 'a', value: '1', variables_reference: 0 }]);
    });
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    expect(obj.getAttribute('aria-busy')).toBe('true');
    release();
    await screen.findByRole('treeitem', { name: /^a/ });
    expect(obj.hasAttribute('aria-busy')).toBe(false);
  });

  it('「加载更多」是树节点:↓ 可到达,Enter 加载下一页,焦点移到新加载的第一项;点击不收起父节点', async () => {
    h.getVariables.mockImplementation(
      async ({ variablesReference, start }: { variablesReference: number; start?: number }) => {
        if (variablesReference === 44) return page([{ name: 'obj', value: '{…}', variables_reference: 50 }]);
        if (variablesReference === 50 && start === undefined) {
          return { ok: true, data: { variables: [{ name: 'a', value: '1' }], truncated: true, next_start: 1 } };
        }
        if (variablesReference === 50 && start === 1) {
          return { ok: true, data: { variables: [{ name: 'b', value: '2' }], truncated: true, next_start: 2 } };
        }
        return page([{ name: 'c', value: '3' }]);
      },
    );
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    const obj = await screen.findByRole('treeitem', { name: /obj/ });
    fireEvent.click(obj);
    const childA = await screen.findByRole('treeitem', { name: /^a/ });
    childA.focus();
    fireEvent.keyDown(childA, { key: 'ArrowDown' });
    const more = screen.getByRole('treeitem', { name: 'Load more' });
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute('aria-level')).toBe('2');
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    // 变量行与「加载更多」是手形光标(VSCode list.css `.monaco-list.mouse-support .monaco-list-row { cursor: pointer }`)
    expect(more.className.split(' ')).toContain('cursor-pointer');
    expect((childA.firstElementChild as HTMLElement).className.split(' ')).toContain('cursor-pointer');

    fireEvent.keyDown(more, { key: 'Enter' });
    const childB = await screen.findByRole('treeitem', { name: /^b/ });
    await waitFor(() => expect(document.activeElement).toBe(childB));
    expect(h.getVariables).toHaveBeenLastCalledWith({ sessionId: 's1', variablesReference: 50, start: 1 });

    // 点击「加载更多」只加载,不冒泡成父节点的展开 / 收起
    fireEvent.click(screen.getByRole('treeitem', { name: 'Load more' }));
    await screen.findByRole('treeitem', { name: /^c/ });
    expect(obj.getAttribute('aria-expanded')).toBe('true');
  });
});

// VSCode:停下时 aria.status 播报「已在断点处暂停」及位置;继续运行不急着播(连按单步不堆积)。
// 播报走全局 announce()(src/lib/announce,见 live-announcer),面板被 dockview 隐藏(DOM 不在文档)时照样播。
// 第 180 轮 B 组:播报由常驻的 debug-status-announcer(订阅 store,DebugPanelPlugin 启动)发出,与调试视图开没开无关
//(此前在视图的会话头里:视图随首次停下才打开、挂载时把当前停点当已播 → 首次停下与视图关闭后的停下都不播)。
describe('停点 / 恢复运行播报', () => {
  let stopAnnouncer: () => void = () => undefined;
  beforeEach(() => {
    prepareAnnouncer(document);
    stopAnnouncer = startDebugStatusAnnouncer();
  });
  afterEach(() => {
    stopAnnouncer();
    // 连同排定中的改投检查一并取消(只移除区域时,本用例刚播的会在 50ms 后改投进下一个用例)
    resetAnnouncerForTests();
    vi.useRealTimers();
  });
  /** 主窗全局 polite 播报区里现存的播报(按顺序)。 */
  const spoken = () =>
    [...document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')].map((el) => el.textContent ?? '');
  /** 会话 id 的停点状态;live(默认):经 stopped 事件实时到达(lastLiveStop),否则如 subscribe 快照恢复。 */
  const setStopped = (stopped: Record<string, unknown> | undefined, id = 's1', live = true) =>
    useDebugStore.setState((s) => {
      const cur = s.sessions.get(id) ?? s.sessions.get('s1')!;
      const sessions = new Map(s.sessions);
      sessions.set(id, { ...cur, id, stopped } as typeof cur);
      const seq = stopped?.stopSeq as number | undefined;
      const fresh = live && seq !== undefined && !(s.lastLiveStop?.sessionId === id && s.lastLiveStop.stopSeq === seq);
      return {
        sessions,
        activeSessionId: stopped ? id : s.activeSessionId,
        ...(fresh ? { lastLiveStop: { sessionId: id, stopSeq: seq, reason: String(stopped!.reason), byUser: false } } : {}),
      };
    });

  it('调试视图没打开 / 已关闭:新的一停照样播;快照恢复的停点不播;视图开着时不重复播', () => {
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2, file: '/repo/c.ts', line: 40 }));
    expect(spoken()).toEqual(['Paused on breakpoint at c.ts:40']);
    act(() => setStopped({ reason: 'step', stopSeq: 3, file: '/repo/c.ts', line: 41 }, 's1', false));
    expect(spoken()).toEqual(['Paused on breakpoint at c.ts:40']);
    const view = render(<DebugPanel />);
    act(() => setStopped({ reason: 'step', stopSeq: 4, file: '/repo/c.ts', line: 42 }));
    view.unmount();
    act(() => setStopped({ reason: 'step', stopSeq: 5, file: '/repo/c.ts', line: 43 }));
    expect(spoken()).toEqual([
      'Paused on breakpoint at c.ts:40',
      'Paused on step at c.ts:42',
      'Paused on step at c.ts:43',
    ]);
  });

  it('会话开始 / 结束 → 「Debugging started.」/「Debugging stopped.」(zh / ko 取 VSCode 语言包)', async () => {
    await act(() => useDebugStore.getState().ingestEvent({ type: 'started', sessionId: 's9' }));
    await act(() => useDebugStore.getState().ingestEvent({ type: 'terminated', sessionId: 's9' }));
    await act(() => useDebugStore.getState().ingestEvent({ type: 'terminated', sessionId: 'unknown' }));
    setLocale('zh');
    await act(() => useDebugStore.getState().ingestEvent({ type: 'started', sessionId: 's8' }));
    setLocale('ko');
    await act(() => useDebugStore.getState().ingestEvent({ type: 'terminated', sessionId: 's8' }));
    expect(spoken()).toEqual(['Debugging started.', 'Debugging stopped.', '已开始调试。', '디버그가 중지되었습니다.']);
  });

  it('已有的停点不播;新的一停 → 「Paused on 原因 at 文件:行」;继续运行稍后播「running」', () => {
    vi.useFakeTimers();
    render(<DebugPanel />);
    expect(spoken()).toEqual([]);
    act(() => setStopped(undefined));
    expect(spoken()).toEqual([]);
    act(() => vi.advanceTimersByTime(RUNNING_ANNOUNCE_DELAY_MS));
    expect(spoken()).toEqual(['running']);
    act(() => setStopped({ reason: 'step', stopSeq: 2, file: '/repo/a.ts', line: 20 }));
    expect(spoken()).toEqual(['running', 'Paused on step at a.ts:20']);
  });

  it('快速连续单步:继续运行后很快又停下 → 不播「running」,只播新停点;同一位置同文本也每次都播', () => {
    vi.useFakeTimers();
    render(<DebugPanel />);
    for (let seq = 2; seq <= 4; seq++) {
      act(() => setStopped(undefined));
      act(() => vi.advanceTimersByTime(50));
      act(() => setStopped({ reason: 'step', stopSeq: seq, file: '/repo/a.ts', line: 20 }));
    }
    act(() => vi.advanceTimersByTime(RUNNING_ANNOUNCE_DELAY_MS * 2));
    expect(spoken()).toEqual(['Paused on step at a.ts:20', 'Paused on step at a.ts:20', 'Paused on step at a.ts:20']);
  });

  it('面板 DOM 不在文档(dockview 隐藏的面板)时停点照样播报', () => {
    const detached = document.createElement('div');
    render(<DebugPanel />, { container: detached });
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2, file: '/repo/c.ts', line: 40 }));
    expect(spoken()).toEqual(['Paused on breakpoint at c.ts:40']);
  });

  it('多个调试会话 → 播报带会话名', () => {
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2, file: '/repo/c.ts', line: 40 }, 's2'));
    expect(spoken()).toEqual(['s2: Paused on breakpoint at c.ts:40']);
  });

  it('停点位置稍后才到 → 等位置到了再播一次(不先播一遍无位置的)', () => {
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2 }));
    expect(spoken()).toEqual([]);
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2, file: '/repo/c.ts', line: 40 }));
    expect(spoken()).toEqual(['Paused on breakpoint at c.ts:40']);
  });

  it('位置一直没到(取栈失败)→ 稍后只播「Paused: 原因」', () => {
    vi.useFakeTimers();
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'exception', stopSeq: 2 }));
    expect(spoken()).toEqual([]);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual(['Paused: exception']);
  });

  it('zh:全角冒号与逗号;原因按当前语言显示', () => {
    setLocale('zh');
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'breakpoint', stopSeq: 2, file: '/repo/a.ts', line: 3 }));
    expect(spoken()).toEqual(['已暂停：断点，a.ts:3']);
  });

  it('ko:原因按当前语言显示;位置未到时只播「일시 중지됨: 원인」', () => {
    vi.useFakeTimers();
    setLocale('ko');
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'pause', stopSeq: 2 }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual(['일시 중지됨: 일시 중지']);
  });

  it('未知原因 → 只播「已暂停」(+ 位置),不念出原始 reason', () => {
    vi.useFakeTimers();
    setLocale('zh');
    render(<DebugPanel />);
    act(() => setStopped({ reason: 'weird-adapter-reason', stopSeq: 2, file: '/repo/a.ts', line: 3 }));
    act(() => setStopped({ reason: 'weird-adapter-reason', stopSeq: 3 }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual(['已暂停：a.ts:3', '已暂停']);
  });
});

// 停点徽章显示 DAP stopped.reason 的本地化名称(同播报共用一张表);未知原因回退「已暂停」。
describe('停点徽章', () => {
  const badgeFor = (reason: string): string | null => {
    seedStoppedSession();
    useDebugStore.setState((s) => {
      const cur = s.sessions.get('s1')!;
      return { sessions: new Map([['s1', { ...cur, stopped: { ...cur.stopped!, reason } }]]) };
    });
    const { container, unmount } = render(<DebugPanel />);
    const text = container.querySelector('.wm-card .wm-badge')?.textContent ?? null;
    unmount();
    return text;
  };

  it('zh / ko / en 按 DAP 常见原因显示本地化名称', () => {
    setLocale('zh');
    expect(
      ['step', 'breakpoint', 'exception', 'pause', 'entry', 'goto', 'function breakpoint', 'data breakpoint', 'instruction breakpoint'].map(badgeFor),
    ).toEqual(['单步', '断点', '异常', '暂停', '入口', '跳转', '函数断点', '数据断点', '指令断点']);
    setLocale('ko');
    expect(badgeFor('pause')).toBe('일시 중지');
    expect(badgeFor('breakpoint')).toBe('중단점');
    setLocale('en');
    expect(badgeFor('function breakpoint')).toBe('function breakpoint');
  });

  it('未知原因 → 「已暂停」', () => {
    setLocale('zh');
    expect(badgeFor('weird-adapter-reason')).toBe('已暂停');
  });
});
