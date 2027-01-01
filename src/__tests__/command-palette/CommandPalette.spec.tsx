// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PICKER_MATCH_CLASS_NAME, pickerRowClassName, pickerRowSecondaryClassName } from '../../plugins/picker/picker-row';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 30,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({ index: i, start: i * 30, size: 30, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));
import { fireEvent, render, cleanup, act } from '@testing-library/react';

const notifyError = vi.fn();
vi.mock('../../notifications/notify', () => ({
  notify: { error: (...a: unknown[]) => notifyError(...a) },
}));

import {
  CommandPalette,
} from '../../plugins/command-palette/CommandPalette';
import { useCommandPaletteStore } from '../../plugins/command-palette/store';
import { useRecentCommandsStore } from '../../plugins/command-palette/recent';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';

beforeEach(() => {
  useCommandPaletteStore.setState({
    isOpen: false,
    query: '',
    selectedIndex: 0,
  });
});
afterEach(() => cleanup());

function makeReg(): CommandRegistry {
  const r = new CommandRegistry();
  r.register({ id: 'save.file', title: '保存文件', hotkey: 'mod+s', fn: vi.fn() });
  r.register({ id: 'open.folder', title: '打开文件夹', fn: vi.fn() });
  r.register({ id: 'quit.app', title: '退出应用', fn: vi.fn() });
  return r;
}

describe('CommandPalette UI', () => {
  it('搜索框 placeholder label 复用,aria-label 与 placeholder 不重复查 catalog', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/command-palette/CommandPalette.tsx'),
      'utf8',
    );

    expect(src).toContain('const placeholderLabel = t(');
    expect(src).toContain('aria-label={placeholderLabel}');
    expect(src).toContain('placeholder={placeholderLabel}');
    expect(
      src.match(/aria-label=\{t\('command_palette\.placeholder'\)\}/g)
        ?.length ?? 0,
    ).toBe(1);
    expect(src).not.toContain("placeholder={t('command_palette.placeholder')}");
  });

  it('行 className 不通过数组 join 重建', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');

    try {
      expect(pickerRowClassName(true)).toContain('border-accent bg-accent/15 text-fg');
      expect(pickerRowClassName(false)).toContain(
        'border-transparent text-fg-muted hover:bg-accent/10',
      );
      expect(joinSpy).not.toHaveBeenCalled();
    } finally {
      joinSpy.mockRestore();
    }
  });

  it('isOpen=false → 不渲染 Modal 内容', () => {
    const { container } = render(<CommandPalette commands={makeReg()} />);
    expect(container.querySelector('.wm-modal-content')).toBeNull();
  });

  it('open 后渲染 Input + 全部命令', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const items = document.querySelectorAll('.wm-modal-content li');
    expect(items.length).toBe(3);
    expect(items[0]!.textContent).toContain('保存文件');
  });

  // a11y(A1):搜索框须有稳定可访问名(aria-label),否则屏幕阅读器聚焦时只读「编辑框」无名。
  // placeholder 不算可靠可访问名。locale-无关:断言 aria-label 非空且与 placeholder 一致。
  it('a11y · 搜索 Input 有 aria-label 可访问名(非仅 placeholder)', () => {
    render(<CommandPalette commands={makeReg()} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();
    const ariaLabel = input!.getAttribute('aria-label') ?? '';
    expect(ariaLabel.length).toBeGreaterThan(0);
    expect(ariaLabel).toBe(input!.getAttribute('placeholder'));
  });

  // a11y(A15):combobox 模式 —— input 经 aria-activedescendant 指向当前高亮 option(焦点
  // 留 input),否则屏幕阅读器按上下键不知高亮哪条。断言 role=combobox + activedescendant
  // 指向存在的 option,且随 selectedIndex 移动。
  it('a11y · input 是 combobox,aria-activedescendant 跟随 selectedIndex', () => {
    render(<CommandPalette commands={makeReg()} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-controls')).toBe('command-palette-listbox');
    const ad0 = input.getAttribute('aria-activedescendant');
    expect(ad0).toBe('command-palette-option-0');
    expect(document.getElementById(ad0!)).not.toBeNull(); // 指向真实存在的 option
    act(() => useCommandPaletteStore.setState({ selectedIndex: 1 }));
    expect(input.getAttribute('aria-activedescendant')).toBe(
      'command-palette-option-1',
    );
    // a11y(A111):selectedIndex 越界(结果变短遗留旧下标)→ aria-activedescendant 须移除,
    // 不能指向不存在的 option id。
    act(() => useCommandPaletteStore.setState({ selectedIndex: 999 }));
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
  });

  // 第七十八轮审计:命令的 precondition(VSCode Action2 precondition / f1)不成立 → 命令面板不列出;打开面板时求值,抛错按不可用。
  it('precondition 不成立 / 抛错的命令不列出,成立的照常列出(打开时求值)', () => {
    const reg = makeReg();
    let available = false;
    reg.register({ id: 'cond.cmd', title: '有条件的命令', precondition: () => available, fn: vi.fn() });
    reg.register({
      id: 'throws.cmd',
      title: '条件抛错的命令',
      precondition: () => {
        throw new Error('x');
      },
      fn: vi.fn(),
    });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const titles = () => Array.from(document.querySelectorAll('.wm-modal-content li')).map((li) => li.textContent ?? '');
    expect(titles()).toHaveLength(3);
    expect(titles().some((x) => x.includes('有条件的命令') || x.includes('条件抛错的命令'))).toBe(false);
    act(() => useCommandPaletteStore.getState().close());
    available = true;
    act(() => useCommandPaletteStore.getState().open());
    expect(titles()).toHaveLength(4);
    expect(titles().some((x) => x.includes('有条件的命令'))).toBe(true);
    expect(() => reg.register({ id: 'bad.cmd', title: 'x', precondition: 1 as never, fn: vi.fn() })).toThrow();
  });

  it('输入 query → fuzzy 过滤', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('退出'));
    const items = document.querySelectorAll('.wm-modal-content li');
    expect(items.length).toBe(1);
    expect(items[0]!.textContent).toContain('退出应用');
  });

  it('全空白 query 按空 query 渲染全部命令', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const initial = document.querySelectorAll('.wm-modal-content li').length;

    act(() => useCommandPaletteStore.getState().setQuery('   '));

    expect(
      (document.querySelector('.wm-modal-content input') as HTMLInputElement)
        .value,
    ).toBe('   ');
    expect(document.querySelectorAll('.wm-modal-content li').length).toBe(
      initial,
    );
  });

  it('无匹配 → 显空态文案', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('xyzabc'));
    expect(
      document.querySelector('.wm-modal-content')!.textContent,
    ).toContain('无匹配');
    // a11y:空态文字只静态显示(与内容同次出现的 role=status 多数读屏不播);「无匹配」经打开即常驻的结果计数区播报。
    expect(document.querySelector('.wm-modal-content [role=status]')).toBeNull();
    const live = document.querySelector('.wm-modal-content [data-picker-visible-count]');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(live?.textContent).toBe('无匹配命令');
    // a11y(A100):无结果时 combobox 仍是展开态(弹层可见显示空态),aria-expanded 须保持 true,
    // 不能随结果数变 false(否则与可见状态矛盾);aria-activedescendant 此时移除。
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    // a11y(A101):listbox 不存在(无结果)→ aria-controls 移除,避免引用悬空。
    expect(input.getAttribute('aria-controls')).toBeNull();
  });

  it('点击命令行 → 执行 fn 并关闭', async () => {
    const reg = new CommandRegistry();
    const fn = vi.fn();
    reg.register({ id: 'do.it', title: 'Do It', fn });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const li = document.querySelector('.wm-modal-content li')!;
    fireEvent.click(li);
    // close synchronously, fn runs after
    await Promise.resolve();
    expect(fn).toHaveBeenCalled();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('执行时面板已关、焦点已还给打开前的元素(VSCode 先 hide 还焦点再执行;依赖焦点的命令按打开前的焦点判断)', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    try {
      const reg = new CommandRegistry();
      let seen: { focused: Element | null; open: boolean; modal: boolean } | null = null;
      reg.register({
        id: 'focus.probe',
        title: 'Focus Probe',
        fn: () => {
          seen = {
            focused: document.activeElement,
            open: useCommandPaletteStore.getState().isOpen,
            modal: document.querySelector('.wm-modal-content') !== null,
          };
        },
      });
      render(<CommandPalette commands={reg} />);
      act(() => useCommandPaletteStore.getState().open());
      const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
      expect(document.activeElement).toBe(input);
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
      expect(seen).toEqual({ focused: opener, open: false, modal: false });
    } finally {
      opener.remove();
    }
  });

  it('显示 hotkey 后缀(KeyCap 渲染:jsdom → other → 多个 kbd 拼成 "CtrlS")', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const firstLi = document.querySelector('.wm-modal-content li')!;
    // jsdom navigator.platform 默认空,detectPlatform 返 'other';
    // KeyCap 拆开 ['Ctrl', 'S'] 各自一个 kbd,textContent 串起来 = "CtrlS"
    const kbds = firstLi.querySelectorAll('kbd.wm-keycap');
    expect(kbds.length).toBe(2);
    expect(kbds[0]?.textContent).toBe('Ctrl');
    expect(kbds[1]?.textContent).toBe('S');
  });
});

describe('CommandPalette · 键盘 + 空 query 排序', () => {
  it('ArrowDown / ArrowUp → 移动 selectedIndex', () => {
    const reg = makeReg();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(useCommandPaletteStore.getState().selectedIndex).toBe(1);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(useCommandPaletteStore.getState().selectedIndex).toBe(0);
  });

  it('Enter → 执行选中命令 + 关闭', async () => {
    const reg = new CommandRegistry();
    const fn = vi.fn();
    reg.register({ id: 'do', title: 'Do', fn });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Enter' });
    await Promise.resolve();
    expect(fn).toHaveBeenCalled();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it('面板开着时注册 / 注销了别的命令 → 选中项跟着原来那条命令,Enter 不执行相邻的另一条(边界审计第 118 轮)', async () => {
    const r = new CommandRegistry();
    const fns = { b: vi.fn(), c: vi.fn(), d: vi.fn() };
    r.register({ id: 'b', title: 'Bravo', fn: fns.b });
    r.register({ id: 'c', title: 'Charlie', fn: fns.c });
    r.register({ id: 'd', title: 'Delta', fn: fns.d });
    useRecentCommandsStore.setState({ list: [] });
    useCommandPaletteStore.setState({ isOpen: true });
    const { getByRole } = render(<CommandPalette commands={r} />);
    const input = getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' }); // Delta
    let alpha = { dispose: (): void => {} };
    act(() => {
      alpha = r.register({ id: 'a', title: 'Alpha', fn: vi.fn() });
    });
    expect(useCommandPaletteStore.getState().selectedIndex).toBe(3);
    act(() => alpha.dispose());
    expect(useCommandPaletteStore.getState().selectedIndex).toBe(2);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(fns.d).toHaveBeenCalledTimes(1);
    expect(fns.c).not.toHaveBeenCalled();
  });

  it('完全没注册任何命令 → 「暂无可用命令」', () => {
    const reg = new CommandRegistry();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    expect(
      document.querySelector('.wm-modal-content')!.textContent,
    ).toContain('暂无可用命令');
  });

  it('category 显示 "Category:" 前缀 + 同时被 fuzzy 匹配', () => {
    const reg = new CommandRegistry();
    reg.register({
      id: 's.open',
      title: 'Open',
      category: 'Settings',
      fn: vi.fn(),
    });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const li = document.querySelector('.wm-modal-content li')!;
    expect(li.textContent).toContain('Settings');

    // fuzzy 用 "settings" 也能命中
    act(() =>
      useCommandPaletteStore.getState().setQuery('settings'),
    );
    expect(document.querySelectorAll('.wm-modal-content li').length).toBe(1);
  });

  // VSCode Quick Input:命中字符加粗高亮(list.highlightForeground)。分类前缀与标题各自高亮,文本连贯(读屏名称不变)。
  it('有 query → 分类与标题里的命中字符包 <mark>(匹配色 + 加粗),行文本不变;空 query 无 mark', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 's.open', title: 'Open', category: 'Settings', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const li = () => document.querySelector('.wm-modal-content li')!;
    expect(li().querySelectorAll('mark')).toHaveLength(0);

    act(() => useCommandPaletteStore.getState().setQuery('sop'));
    const marks = Array.from(li().querySelectorAll('mark'));
    expect(marks.map((m) => m.textContent)).toEqual(['S', 'Op']);
    for (const m of marks) expect(m.className).toBe(PICKER_MATCH_CLASS_NAME);
    expect(li().textContent).toBe('Settings:Open');
  });

  // 子序列没命中、按词命中(分隔符等价)的行同样高亮(VSCode labelHighlights = WORD_FILTER);此前不标任何字符
  it('按词命中的 `settings-open` / `settings  open` → 高亮两个词', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 's.open', title: 'Open', category: 'Settings', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const li = () => document.querySelector('.wm-modal-content li')!;
    for (const q of ['settings-open', 'settings  open']) {
      act(() => useCommandPaletteStore.getState().setQuery(q));
      expect(Array.from(li().querySelectorAll('mark')).map((m) => m.textContent), q).toEqual(['Settings:', 'Open']);
    }
  });

  // 子序列只取每个字符最早出现的位置:「set」在 Selection: Add Cursor Above 凑出高分。真命中(连续子串 / 按词首,VSCode WORD_FILTER)
  // 排在凑出来的前面,高亮也优先连续子串
  it('「set」→ 连续命中的 Preferences: Open Settings 排第一,高亮 Set', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'c.above', title: 'Add Cursor Above', category: 'Selection', fn: vi.fn() });
    reg.register({ id: 'v.close', title: 'Close Editor', category: 'View', fn: vi.fn() });
    reg.register({ id: 'p.settings', title: 'Open Settings', category: 'Preferences', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('set'));
    const first = document.querySelector('.wm-modal-content li')!;
    expect(first.textContent).toBe('Preferences:Open Settings');
    expect(Array.from(first.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['Set']);
  });

  it('分类含小写后变长的 İ:按词命中的高亮不错位', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'i.settings', title: 'Open Settings', category: 'İzmir', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().setQuery('set'));
    const first = document.querySelector('.wm-modal-content li')!;
    expect(Array.from(first.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['Set']);
  });

  // VSCode commandsQuickAccess:label = `{0}: {1}`(分类: 标题),过滤对 label 做 —— 照显示的「分类: 标题」输入即可命中。
  it('照显示输入「Settings: Open」/「Settings:」可搜到;冒号随分类高亮,标题命中位置不偏', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 's.open', title: 'Open', category: 'Settings', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const rows = () => document.querySelectorAll('.wm-modal-content li');
    for (const q of ['Settings: Open', 'settings:', 'Settings Open']) {
      act(() => useCommandPaletteStore.getState().setQuery(q));
      expect(rows(), q).toHaveLength(1);
    }
    act(() => useCommandPaletteStore.getState().setQuery('Settings: Open'));
    expect(Array.from(rows()[0]!.querySelectorAll('mark')).map((m) => m.textContent)).toEqual(['Settings:', 'Open']);
    expect(rows()[0]!.textContent).toBe('Settings:Open');
  });

  // VSCode commandsQuickAccess:空查询时其余命令按完整 label「分类: 标题」localeCompare,Developer 分类排最后。
  it('空 query:未执行过的命令按完整「分类: 标题」排序,开发者分类排在最后', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'dev.a', title: 'Alpha', category: 'Developer', categoryKey: 'commands.developer.category', fn: vi.fn() });
    reg.register({ id: 'view.z', title: 'Aardvark', category: 'View', fn: vi.fn() });
    reg.register({ id: 'file.b', title: 'Zebra', category: 'File', fn: vi.fn() });
    reg.register({ id: 'plain', title: 'Middle', fn: vi.fn() });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const titles = Array.from(document.querySelectorAll('.wm-modal-content li')).map((li) => li.textContent);
    expect(titles).toEqual(['File:Zebra', 'Middle', 'View:Aardvark', '开发者:Alpha']);
  });

  // VSCode commandsHistory 默认 50 条(workbench.commandPalette.history),空查询时历史里的命令全部置顶、越近越前;
  // 历史里当前不可用 / 已注销的命令跳过,不占名额。
  it('空 query:历史里的命令全部置顶(越近越前,不止 5 条),不可用的跳过', () => {
    const reg = new CommandRegistry();
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
    for (const id of ids) reg.register({ id, title: `T ${id}`, fn: vi.fn() });
    reg.register({ id: 'hidden', title: 'Hidden', precondition: () => false, fn: vi.fn() });
    reg.register({ id: 'a.first', title: 'A First', fn: vi.fn() });
    const recent = ['c7', 'hidden', 'c6', 'c5', 'c4', 'c3', 'c2', 'c1'];
    useRecentCommandsStore.setState({ list: recent.map((id, i) => ({ id, ts: 100 - i })) });
    try {
      render(<CommandPalette commands={reg} />);
      act(() => useCommandPaletteStore.getState().open());
      const titles = Array.from(document.querySelectorAll('.wm-modal-content li')).map((li) => li.textContent);
      expect(titles).toEqual(['T c7', 'T c6', 'T c5', 'T c4', 'T c3', 'T c2', 'T c1', 'A First']);
    } finally {
      useRecentCommandsStore.setState({ list: [] });
    }
  });

  // VSCode commandsQuickAccess 过滤后排序:命令历史(commandsHistory.peek)里的排在前、越近越前,其余在后。
  it('有 query 时最近执行过的命令排在前(越近越前),其余照旧', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'open.file', title: 'Open File', fn: vi.fn() });
    reg.register({ id: 'reopen.editor', title: 'Reopen Closed Editor', fn: vi.fn() });
    reg.register({ id: 'open.recent', title: 'Open Recent', fn: vi.fn() });
    useRecentCommandsStore.setState({
      list: [
        { id: 'open.recent', ts: 2 },
        { id: 'reopen.editor', ts: 1 },
      ],
    });
    try {
      render(<CommandPalette commands={reg} />);
      act(() => useCommandPaletteStore.getState().open());
      act(() => useCommandPaletteStore.getState().setQuery('open'));
      const titles = Array.from(document.querySelectorAll('.wm-modal-content li')).map((li) => li.textContent);
      expect(titles).toEqual(['Open Recent', 'Reopen Closed Editor', 'Open File']);
    } finally {
      useRecentCommandsStore.setState({ list: [] });
    }
  });

  // VSCode commandsQuickAccess WORD_FILTER = or(matchesBaseContiguousSubString, matchesWords):历史排序只作用于这样的真命中。
  // 只靠宽松子序列凑出来的弱命中(save → a(dd) c(ursor) …)即使最近执行过也不提前,仍按分数排在强命中之后。
  it('有 query 时最近执行过但只是子序列弱命中的命令不提前;强命中的最近命令照样提前', () => {
    const reg = new CommandRegistry();
    reg.register({ id: 'cursor.above', title: 'Add Cursor Above', fn: vi.fn() });
    reg.register({ id: 'line.above', title: 'Insert Line Above', fn: vi.fn() });
    reg.register({ id: 'file.save', title: 'Save', category: 'File', fn: vi.fn() });
    reg.register({ id: 'file.saveAs', title: 'Save As…', category: 'File', fn: vi.fn() });
    reg.register({ id: 'file.saveAll', title: 'Save All', category: 'File', fn: vi.fn() });
    const titles = () => Array.from(document.querySelectorAll('.wm-modal-content li')).map((li) => li.textContent);
    try {
      useRecentCommandsStore.setState({ list: [{ id: 'cursor.above', ts: 2 }, { id: 'line.above', ts: 1 }] });
      render(<CommandPalette commands={reg} />);
      act(() => useCommandPaletteStore.getState().open());
      act(() => useCommandPaletteStore.getState().setQuery('save'));
      const list = titles();
      expect(list.slice(0, 3).sort()).toEqual(['File:Save', 'File:Save All', 'File:Save As…']);
      expect(list.slice(3).sort()).toEqual(['Add Cursor Above', 'Insert Line Above']);

      // 最近执行过且强命中(按词:「f s a」→ File: Save All;连续子串:「save all」)的仍排最前
      act(() => useCommandPaletteStore.getState().close());
      useRecentCommandsStore.setState({ list: [{ id: 'cursor.above', ts: 3 }, { id: 'file.saveAll', ts: 2 }] });
      for (const q of ['save', 'f s a', 'fsa']) {
        act(() => useCommandPaletteStore.getState().open());
        act(() => useCommandPaletteStore.getState().setQuery(q));
        expect(titles()[0], q).toBe('File:Save All');
        act(() => useCommandPaletteStore.getState().close());
      }
    } finally {
      useRecentCommandsStore.setState({ list: [] });
    }
  });

  it('subscribe registry → 后注册的命令立即出现在列表', () => {
    const reg = new CommandRegistry();
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    expect(
      document.querySelector('.wm-modal-content')!.textContent,
    ).toContain('暂无可用命令');

    act(() => {
      reg.register({ id: 'late', title: 'Late', fn: vi.fn() });
    });
    expect(
      document.querySelector('.wm-modal-content')!.textContent,
    ).toContain('Late');
  });

  // 第二十一轮 P1-AX:命令抛错不再静默 console.warn,而是经 notify.error 弹给用户
  // (面板已关,旧实现下用户看不到任何失败反馈)。
  it('execute 命令抛错 → notify.error(含 title),UI 不抛', async () => {
    notifyError.mockReset();
    const reg = new CommandRegistry();
    reg.register({
      id: 'bad',
      title: 'Bad',
      fn: () => {
        throw new Error('boom');
      },
    });
    render(<CommandPalette commands={reg} />);
    act(() => useCommandPaletteStore.getState().open());
    const li = document.querySelector('.wm-modal-content li')!;
    fireEvent.click(li);
    // 等 microtask
    await Promise.resolve();
    await Promise.resolve();
    expect(notifyError).toHaveBeenCalled();
    expect(String(notifyError.mock.calls[0]?.[0])).toContain('Bad');
    expect(String(notifyError.mock.calls[0]?.[0])).toContain('boom');
  });
});

// VSCode:本地化界面下命令面板同时匹配英文原名(commandAlias);命中的是英文而非本地化文本时,行尾用次要色显示英文名。
// 英文原文 = en catalog 里 titleKey / categoryKey 的值(无 key 或 en 无此 key 时用 CommandSpec 的 title / category ——
// 约定它们是英文 fallback)。
describe('CommandPalette · 本地化界面可搜英文命令名', () => {
  function makeLocalizedReg(): CommandRegistry {
    const r = new CommandRegistry();
    r.register({
      id: 'workbench.action.files.openFolder',
      title: 'Open Folder…',
      titleKey: 'commands.file.open_folder.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      fn: vi.fn(),
    });
    r.register({ id: 'quit.app', title: '退出应用', fn: vi.fn() });
    return r;
  }
  function search(q: string): HTMLLIElement[] {
    render(<CommandPalette commands={makeLocalizedReg()} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: q } });
    return Array.from(document.querySelectorAll<HTMLLIElement>('.wm-modal-content li'));
  }
  afterEach(async () => {
    const { setLocale } = await import('../../i18n/translate');
    setLocale('zh');
  });

  it('zh:输入英文「open folder」命中「文件: 打开文件夹…」,行尾以 picker 次要色显示英文名 File: Open Folder…', () => {
    const rows = search('open folder');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('打开文件夹…');
    const alias = rows[0]!.querySelector('[data-command-alias]');
    expect(alias?.textContent).toBe('File: Open Folder…');
    // 次要色走 picker-row 的对比度契约:常态 text-fg-dim,选中 / 悬停换 text-fg-muted(accent 底上保持 ≥ 4.5)。
    expect(alias?.className).toContain(pickerRowSecondaryClassName(true));
    expect(pickerRowSecondaryClassName(false)).toContain('text-fg-dim');
  });

  // 只靠英文原名命中:显示的本地化标题里没有命中字符 → 不高亮(行尾英文名只作说明,不另高亮)。
  it('zh:只靠英文原名命中 → 标题与行尾英文名都不加 mark', () => {
    const rows = search('open folder');
    expect(rows[0]!.querySelectorAll('mark')).toHaveLength(0);
  });

  // 第 86 轮:本地化标题里留着拉丁字母的命令(Markdown: …)只靠子序列凑出 r…w,排在英文原名真命中的「Reload Window」之前,
  // Enter 执行错命令(真命中 / 弱命中此前只在本地、英文两组内各自划分)。
  function searchIn(r: CommandRegistry, q: string): HTMLLIElement[] {
    render(<CommandPalette commands={r} />);
    act(() => useCommandPaletteStore.getState().open());
    const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: q } });
    return Array.from(document.querySelectorAll<HTMLLIElement>('.wm-modal-content li'));
  }
  function makeMarkdownReg(): CommandRegistry {
    const r = new CommandRegistry();
    r.register({
      id: 'markdown.editMode',
      title: 'Switch to Edit Mode',
      titleKey: 'commands.markdown.edit_mode.title',
      category: 'Markdown',
      categoryKey: 'commands.markdown.category',
      fn: vi.fn(),
    });
    r.register({
      id: 'workbench.action.reloadWindow',
      title: 'Reload Window',
      titleKey: 'commands.window.reload.title',
      category: 'Window',
      categoryKey: 'commands.window.category',
      fn: vi.fn(),
    });
    return r;
  }

  it('zh:英文原名的真命中排在本地化文本的弱子序列命中之前(「rw」→ Reload Window 在 Markdown: … 之前)', () => {
    const rows = searchIn(makeMarkdownReg(), 'rw');
    expect(rows[0]!.querySelector('[data-command-alias]')?.textContent).toBe('Window: Reload Window');
  });

  it('zh:本地化文本只是弱命中、英文原名真命中(「mo」→ Edit Mode)→ 行尾显示英文名,不在无关字符上高亮', () => {
    const rows = searchIn(makeMarkdownReg(), 'mo');
    expect(rows[0]!.querySelector('[data-command-alias]')?.textContent).toBe('Markdown: Switch to Edit Mode');
    expect(rows[0]!.querySelectorAll('mark')).toHaveLength(0);
  });

  it('zh:英文分类前缀也可搜(「file open」)', () => {
    expect(search('file open')).toHaveLength(1);
  });

  it('zh:照显示格式输入「文件: 打开」/ 英文原名「File: Open Folder」都可搜到', () => {
    expect(search('文件: 打开')).toHaveLength(1);
    cleanup();
    const rows = search('File: Open Folder');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('[data-command-alias]')?.textContent).toBe('File: Open Folder…');
  });

  it('zh:命中本地化文本时不显示英文名', () => {
    const rows = search('打开文件');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('[data-command-alias]')).toBeNull();
  });

  it('en:不重复显示英文名(本地化即英文)', async () => {
    const { setLocale } = await import('../../i18n/translate');
    setLocale('en');
    const rows = search('open folder');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('[data-command-alias]')).toBeNull();
  });

  it('英文原名与本地化相同(无 titleKey、title 非英文)→ 不另拼别名,搜英文无结果', () => {
    expect(search('quit')).toHaveLength(0);
  });
});
