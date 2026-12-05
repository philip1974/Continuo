// @vitest-environment jsdom
// BDD:编辑区无 tab 时的空状态(对齐 VSCode 空编辑区水印:Show All Commands / Open Folder / Go to File + 快捷键)。
// 无工作区 →「显示所有命令 ⇧⌘P」「打开最近的文件夹 ⌃R」「打开文件」「打开文件夹 ⌘O」「新建无标题文本文件 ⌘N」(VSCode
// emptyWindowEntries 顺序);有工作区 →「转到文件 ⌘P」「在文件中查找 ⇧⌘F」「新建终端 ⌘T」「显示所有命令 ⇧⌘P」。
// 每项是可聚焦按钮,快捷键标签取命令的实际生效绑定(改键 / 解绑后跟随)。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, cleanup, fireEvent, screen } from '@testing-library/react';
import { notifyLocaleChange, setLocale, t } from '@/i18n';
import { EditorWelcome } from '../../panels/Editor/EditorWelcome';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useKeybindingsStore } from '../../plugins/keybindings/keybindings-store';
import { useCommandPaletteStore } from '../../plugins/command-palette/store';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { coApp } from '../../plugins/co-app';
import { OPEN_FOLDER_COMMAND } from '../../panels/Explorer/explorer-commands';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { makeChildDocument } from '../_helpers/child-document';

let platformDesc: PropertyDescriptor | undefined;
function setPlatform(value: string): void {
  Object.defineProperty(navigator, 'platform', { value, configurable: true });
}

beforeEach(() => {
  platformDesc = Object.getOwnPropertyDescriptor(navigator, 'platform');
  setPlatform('MacIntel');
  act(() => {
    setLocale('zh');
    notifyLocaleChange();
  });
  useWorkspaceStore.setState({ root: null });
  useKeybindingsStore.setState({ overrides: {} });
  useCommandPaletteStore.getState().close();
  useQuickOpenStore.getState().close();
});

afterEach(() => {
  cleanup();
  if (platformDesc) Object.defineProperty(navigator, 'platform', platformDesc);
});

/** 按钮里的 KeyCap 文本(逐个 kbd)。 */
function keycaps(button: HTMLElement): string[] {
  return [...button.querySelectorAll('kbd')].map((k) => k.textContent ?? '');
}

describe('EditorWelcome · 无工作区', () => {
  it('至少有「打开文件夹 ⌘O」「显示所有命令 ⇧⌘P」(其余命令未注册时不列),不再提示「在资源管理器中单击文件」', () => {
    const { container } = render(<EditorWelcome />);
    expect(container.textContent).toContain(t('editor.welcome.title'));
    const open = screen.getByRole('button', { name: new RegExp(t('editor.welcome.open_folder')) });
    const cmds = screen.getByRole('button', { name: new RegExp(t('editor.welcome.show_commands')) });
    expect(keycaps(open)).toEqual(['⌘', 'O']);
    expect(keycaps(cmds)).toEqual(['⇧', '⌘', 'P']);
    expect(screen.queryByRole('button', { name: new RegExp(t('editor.welcome.quick_open')) })).toBeNull();
    expect(container.textContent).not.toContain('单击文件');
    expect(container.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
  });

  it('文字被截断时悬停可见全文:每项名称上有 title = 全文;按钮本身不加 title(不重复朗读)', () => {
    const { container } = render(<EditorWelcome />);
    const labels = [...container.querySelectorAll<HTMLElement>('[data-welcome-label]')];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.getAttribute('title')).toBe(label.textContent);
      expect(label.closest('button')!.hasAttribute('title')).toBe(false);
    }
  });

  it('点「打开文件夹」执行已注册的打开文件夹命令', () => {
    const fn = vi.fn();
    const reg = coApp.commands.register({ ...OPEN_FOLDER_COMMAND, title: 'Open Folder…', fn });
    try {
      render(<EditorWelcome />);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(t('editor.welcome.open_folder')) }));
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      reg.dispose();
    }
  });

  it('点「显示所有命令」打开命令面板', () => {
    render(<EditorWelcome />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('editor.welcome.show_commands')) }));
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it('打开文件夹改键后标签跟随;解绑后不显示快捷键', () => {
    const reg = coApp.commands.register({ ...OPEN_FOLDER_COMMAND, title: 'Open Folder…', fn: vi.fn() });
    try {
      render(<EditorWelcome />);
      const name = new RegExp(t('editor.welcome.open_folder'));
      act(() => useKeybindingsStore.getState().setHotkey(OPEN_FOLDER_COMMAND.id, 'mod+alt+k'));
      expect(keycaps(screen.getByRole('button', { name }))).toEqual(['⌥', '⌘', 'K']);
      act(() => useKeybindingsStore.getState().setHotkey(OPEN_FOLDER_COMMAND.id, ''));
      expect(keycaps(screen.getByRole('button', { name }))).toEqual([]);
    } finally {
      reg.dispose();
    }
  });

  it('非 mac 平台按 Ctrl 显示', () => {
    setPlatform('Linux x86_64');
    render(<EditorWelcome />);
    const cmds = screen.getByRole('button', { name: new RegExp(t('editor.welcome.show_commands')) });
    expect(keycaps(cmds)).toEqual(['Ctrl', 'Shift', 'P']);
  });
});

// VSCode editorGroupWatermark emptyWindowEntries:showCommands → openRecent → openFile, openFolder → (mac) newUntitledFile。
// 新用户没打开文件夹时也能直接打开单个文件 / 新建文件 / 回到最近的文件夹。
describe('EditorWelcome · 无工作区:五项入口', () => {
  const RECENT = { id: 'workbench.action.openRecent', hotkey: 'ctrl+r' } as const;
  const OPEN_FILE = { id: 'workbench.action.files.openFile' } as const;
  const NEW_UNTITLED = { id: 'workbench.action.files.newUntitledFile', hotkey: 'mod+n' } as const;
  function registerCommands() {
    const fns = { recent: vi.fn(), openFile: vi.fn(), folder: vi.fn(), untitled: vi.fn() };
    const regs = [
      coApp.commands.register({ ...RECENT, title: 'Open Recent…', fn: fns.recent }),
      coApp.commands.register({ ...OPEN_FILE, title: 'Open File…', fn: fns.openFile }),
      coApp.commands.register({ ...OPEN_FOLDER_COMMAND, title: 'Open Folder…', fn: fns.folder }),
      coApp.commands.register({ ...NEW_UNTITLED, title: 'New Untitled Text File', fn: fns.untitled }),
    ];
    return { fns, dispose: () => regs.forEach((r) => r.dispose()) };
  }
  const order = (c: HTMLElement) =>
    [...c.querySelectorAll('[data-welcome-action]')].map((b) => b.getAttribute('data-welcome-action'));

  it('顺序与快捷键:显示所有命令 ⇧⌘P → 打开最近的文件夹 ⌃R → 打开文件 → 打开文件夹 ⌘O → 新建无标题文本文件 ⌘N', () => {
    const cmds = registerCommands();
    try {
      const { container } = render(<EditorWelcome />);
      expect(order(container)).toEqual(['show-commands', 'open-recent', 'open-file', 'open-folder', 'new-untitled']);
      const btn = (id: string) => container.querySelector<HTMLElement>(`[data-welcome-action="${id}"]`)!;
      expect(btn('open-recent').textContent).toContain(t('editor.welcome.open_recent'));
      expect(btn('open-file').textContent).toContain(t('editor.welcome.open_file'));
      expect(btn('new-untitled').textContent).toContain(t('editor.welcome.new_untitled'));
      expect(keycaps(btn('open-recent'))).toEqual(['⌃', 'R']);
      expect(keycaps(btn('open-file'))).toEqual([]);
      expect(keycaps(btn('new-untitled'))).toEqual(['⌘', 'N']);
      fireEvent.click(btn('open-recent'));
      fireEvent.click(btn('open-file'));
      fireEvent.click(btn('new-untitled'));
      expect(cmds.fns.recent).toHaveBeenCalledTimes(1);
      expect(cmds.fns.openFile).toHaveBeenCalledTimes(1);
      expect(cmds.fns.untitled).toHaveBeenCalledTimes(1);
    } finally {
      cmds.dispose();
    }
  });

  it('快捷键走实际生效绑定:给打开文件绑键后显示,新建文本文件解绑后不显示', () => {
    const cmds = registerCommands();
    try {
      const { container } = render(<EditorWelcome />);
      const btn = (id: string) => container.querySelector<HTMLElement>(`[data-welcome-action="${id}"]`)!;
      act(() => useKeybindingsStore.getState().setHotkey(OPEN_FILE.id, 'mod+alt+o'));
      act(() => useKeybindingsStore.getState().setHotkey(NEW_UNTITLED.id, ''));
      expect(keycaps(btn('open-file'))).toEqual(['⌥', '⌘', 'O']);
      expect(keycaps(btn('new-untitled'))).toEqual([]);
    } finally {
      cmds.dispose();
    }
  });

  it('有工作区不列这三项', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    const cmds = registerCommands();
    try {
      const { container } = render(<EditorWelcome />);
      expect(order(container)).not.toContain('open-file');
      expect(order(container)).not.toContain('open-recent');
      expect(order(container)).not.toContain('new-untitled');
    } finally {
      cmds.dispose();
    }
  });
});

describe('EditorWelcome · 有工作区', () => {
  it('显示「转到文件 ⌘P」「显示所有命令 ⇧⌘P」,点转到文件打开文件选择器', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    render(<EditorWelcome />);
    expect(screen.queryByRole('button', { name: new RegExp(t('editor.welcome.open_folder')) })).toBeNull();
    const qo = screen.getByRole('button', { name: new RegExp(t('editor.welcome.quick_open')) });
    expect(keycaps(qo)).toEqual(['⌘', 'P']);
    fireEvent.click(qo);
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
  });
});

// VSCode 有工作区时的水印还列 Find in Files / Toggle Terminal:首次使用时终端与全局搜索也有入口。
describe('EditorWelcome · 有工作区:在文件中查找 / 新建终端', () => {
  const FIND = { id: 'workbench.action.findInFiles', hotkey: 'mod+shift+f' } as const;
  const TERMINAL = { id: 'terminal.new', hotkey: 'mod+t' } as const;
  /** 注册两条命令(核心插件里的同 id / 默认键)。 */
  function registerCommands(find = vi.fn(), terminal = vi.fn()) {
    const regs = [
      coApp.commands.register({ ...FIND, title: 'Find in Files', fn: find }),
      coApp.commands.register({ ...TERMINAL, title: 'New Terminal', fn: terminal }),
    ];
    return { find, terminal, dispose: () => regs.forEach((r) => r.dispose()) };
  }
  const findName = () => new RegExp(t('editor.welcome.find_in_files'));
  const terminalName = () => new RegExp(t('editor.welcome.new_terminal'));

  it('列「在文件中查找 ⇧⌘F」「新建终端 ⌘T」,顺序:转到文件 → 在文件中查找 → 新建终端 → 显示所有命令', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    const cmds = registerCommands();
    try {
      const { container } = render(<EditorWelcome />);
      expect(keycaps(screen.getByRole('button', { name: findName() }))).toEqual(['⇧', '⌘', 'F']);
      expect(keycaps(screen.getByRole('button', { name: terminalName() }))).toEqual(['⌘', 'T']);
      const order = [...container.querySelectorAll('[data-welcome-action]')].map((b) => b.getAttribute('data-welcome-action'));
      expect(order).toEqual(['quick-open', 'find-in-files', 'new-terminal', 'show-commands']);
    } finally {
      cmds.dispose();
    }
  });

  it('点击执行已注册的对应命令', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    const cmds = registerCommands();
    try {
      render(<EditorWelcome />);
      fireEvent.click(screen.getByRole('button', { name: findName() }));
      expect(cmds.find).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: terminalName() }));
      expect(cmds.terminal).toHaveBeenCalledTimes(1);
    } finally {
      cmds.dispose();
    }
  });

  it('快捷键取实际生效绑定:改键后跟随、解绑后不显示、被别的命令抢占(冲突落败)后不显示', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    const cmds = registerCommands();
    try {
      render(<EditorWelcome />);
      act(() => useKeybindingsStore.getState().setHotkey(TERMINAL.id, 'mod+alt+j'));
      expect(keycaps(screen.getByRole('button', { name: terminalName() }))).toEqual(['⌥', '⌘', 'J']);
      act(() => useKeybindingsStore.getState().setHotkey(TERMINAL.id, ''));
      expect(keycaps(screen.getByRole('button', { name: terminalName() }))).toEqual([]);
      // 别的命令改绑到 ⇧⌘F:按下执行它(后者胜)→「在文件中查找」不再显示 ⇧⌘F
      const other = coApp.commands.register({ id: 'test.other', title: 'Other', hotkey: 'mod+alt+o', fn: vi.fn() });
      try {
        act(() => useKeybindingsStore.getState().setHotkey('test.other', 'mod+shift+f'));
        expect(keycaps(screen.getByRole('button', { name: findName() }))).toEqual([]);
      } finally {
        other.dispose();
      }
    } finally {
      cmds.dispose();
    }
  });

  it('命令晚于界面注册 → 补上这两行(订阅命令注册表)', () => {
    useWorkspaceStore.setState({ root: '/ws' });
    render(<EditorWelcome />);
    expect(screen.queryByRole('button', { name: findName() })).toBeNull();
    let cmds: ReturnType<typeof registerCommands> | undefined;
    act(() => {
      cmds = registerCommands();
    });
    try {
      expect(keycaps(screen.getByRole('button', { name: findName() }))).toEqual(['⇧', '⌘', 'F']);
      expect(screen.getByRole('button', { name: terminalName() })).toBeTruthy();
    } finally {
      cmds?.dispose();
    }
  });

  it('无工作区不列这两行', () => {
    const cmds = registerCommands();
    try {
      render(<EditorWelcome />);
      expect(screen.queryByRole('button', { name: findName() })).toBeNull();
      expect(screen.queryByRole('button', { name: terminalName() })).toBeNull();
    } finally {
      cmds.dispose();
    }
  });
});

describe('EditorWelcome · 文案与命令标题一致', () => {
  // VSCode 水印同款:水印项 = 对应命令标题去掉末尾「…」(命令面板 / 快捷键页显示「转到文件…」,水印显示「转到文件」)。
  it.each([
    ['en', en],
    ['zh', zh],
    ['ko', ko],
  ] as const)('%s', (_locale, catalog) => {
    const pairs = [
      ['editor.welcome.open_folder', 'commands.file.open_folder.title'],
      ['editor.welcome.open_file', 'commands.file.open_file.title'],
      ['editor.welcome.open_recent', 'commands.file.open_recent.title'],
      ['editor.welcome.new_untitled', 'commands.file.new_untitled.title'],
      ['editor.welcome.quick_open', 'commands.quick_open.title'],
      ['editor.welcome.show_commands', 'commands.show_commands.title'],
      ['editor.welcome.find_in_files', 'commands.search.find_in_files.title'],
      ['editor.welcome.new_terminal', 'commands.terminal.new.title'],
    ] as const;
    for (const [watermark, command] of pairs) {
      expect(catalog[watermark], watermark).toBe(catalog[command].replace(/…$/, ''));
    }
  });
});

// 矮 / 窄空间(VSCode 水印空间不足时隐藏条目):先隐藏图标,再整行隐藏放不下的行;标签被挤到看不见的行整行隐藏,
// 不只剩键帽。隐藏的行 inert(不可聚焦)+ 不可见 + 折叠为 0 高。取舍算法见 welcome-fit.spec.ts;真实布局见 e2e
// editor-welcome-small-space.spec.ts。jsdom 无布局:按 data 属性桩出各元素尺寸。
describe('EditorWelcome · 矮 / 窄空间', () => {
  const restores: Array<() => void> = [];
  function stubGeometry(sizes: (el: HTMLElement) => Partial<Record<'clientHeight' | 'clientWidth' | 'offsetHeight' | 'scrollWidth', number>>): void {
    for (const prop of ['clientHeight', 'clientWidth', 'offsetHeight', 'scrollWidth'] as const) {
      const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop) ?? Object.getOwnPropertyDescriptor(Element.prototype, prop);
      Object.defineProperty(HTMLElement.prototype, prop, {
        configurable: true,
        get(this: HTMLElement) {
          return sizes(this)[prop] ?? 0;
        },
      });
      restores.push(() => {
        if (desc) Object.defineProperty(HTMLElement.prototype, prop, desc);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
      });
    }
    const style = document.createElement('style');
    style.textContent = '[data-welcome-label] { font-size: 13px; }';
    document.head.appendChild(style);
    restores.push(() => style.remove());
  }
  afterEach(() => {
    while (restores.length > 0) restores.pop()!();
  });

  it('未布局(所在面板隐藏 / 无尺寸)→ 图标与全部行照常显示', () => {
    const { container } = render(<EditorWelcome />);
    expect(container.querySelector('[data-welcome-icon]')!.className).not.toMatch(/\bhidden\b/);
    for (const li of container.querySelectorAll('li')) expect(li.hasAttribute('inert')).toBe(false);
  });

  it('高度不足 → 图标隐藏;标签被挤到 0 宽的行整行隐藏(inert、不可见),其余行保留', () => {
    stubGeometry((el) => {
      if (el.matches('[data-welcome-icon]')) return { offsetHeight: 112 };
      if (el.matches('[data-welcome-title]')) return { offsetHeight: 24 };
      if (el.matches('[data-welcome-action]')) return { offsetHeight: 30 };
      if (el.matches('[data-welcome-label]')) {
        const narrow = el.closest('[data-welcome-action="open-folder"]') !== null;
        return { clientWidth: narrow ? 0 : 80, scrollWidth: 80 };
      }
      if (el.querySelector(':scope > [data-welcome-icon]')) return { clientHeight: 150, clientWidth: 300 };
      return {};
    });
    const { container } = render(<EditorWelcome />);
    expect(container.querySelector('[data-welcome-icon]')!.className).toMatch(/\bhidden\b/);
    const row = (id: string) => container.querySelector(`[data-welcome-action="${id}"]`)!.closest('li')!;
    expect(row('show-commands').hasAttribute('inert')).toBe(false);
    expect(row('open-folder').hasAttribute('inert')).toBe(true);
    expect(row('open-folder').className).toMatch(/\binvisible\b/);
    expect(row('open-folder').className).toMatch(/\bh-0\b/);
  });

  it('空间足够 → 图标与全部行显示', () => {
    stubGeometry((el) => {
      if (el.matches('[data-welcome-icon]')) return { offsetHeight: 112 };
      if (el.matches('[data-welcome-title]')) return { offsetHeight: 24 };
      if (el.matches('[data-welcome-action]')) return { offsetHeight: 30 };
      if (el.matches('[data-welcome-label]')) return { clientWidth: 80, scrollWidth: 80 };
      if (el.querySelector(':scope > [data-welcome-icon]')) return { clientHeight: 800, clientWidth: 600 };
      return {};
    });
    const { container } = render(<EditorWelcome />);
    expect(container.querySelector('[data-welcome-icon]')!.className).not.toMatch(/\bhidden\b/);
    for (const li of container.querySelectorAll('li')) expect(li.hasAttribute('inert')).toBe(false);
  });

  // 空编辑器组移到 popout 子窗:只移动 DOM、不重挂。主窗的 ResizeObserver 观察子窗里的元素要等主窗下一次渲染才派发 →
  // 所在窗口(hostWindow)变化后用子窗的 ResizeObserver 重新观察,子窗变矮即隐藏图标。
  it('移到 popout 子窗后:子窗变矮 → 由子窗的 ResizeObserver 重新判断,图标隐藏', () => {
    const height = { current: 800 };
    stubGeometry((el) => {
      if (el.matches('[data-welcome-icon]')) return { offsetHeight: 112 };
      if (el.matches('[data-welcome-title]')) return { offsetHeight: 24 };
      if (el.matches('[data-welcome-action]')) return { offsetHeight: 30 };
      if (el.matches('[data-welcome-label]')) return { clientWidth: 80, scrollWidth: 80 };
      if (el.querySelector(':scope > [data-welcome-icon]')) return { clientHeight: height.current, clientWidth: 600 };
      return {};
    });
    const child = makeChildDocument();
    const callbacks: Array<{ cb: () => void; el: Element | null }> = [];
    const childWin = child.win as unknown as { ResizeObserver: unknown };
    childWin.ResizeObserver = class {
      private entry: { cb: () => void; el: Element | null };
      constructor(cb: () => void) {
        this.entry = { cb, el: null };
        callbacks.push(this.entry);
      }
      observe(el: Element) {
        this.entry.el = el;
      }
      disconnect() {
        this.entry.el = null;
      }
    };
    try {
      const { container, rerender } = render(<EditorWelcome hostWindow={window} />);
      const root = container.firstElementChild!;
      expect(container.querySelector('[data-welcome-icon]')!.className).not.toMatch(/\bhidden\b/);
      child.host.appendChild(container);
      rerender(<EditorWelcome hostWindow={child.win} />);
      height.current = 150;
      act(() => {
        for (const o of callbacks) if (o.el === root) o.cb();
      });
      expect(container.querySelector('[data-welcome-icon]')!.className).toMatch(/\bhidden\b/);
    } finally {
      cleanup();
      child.dispose();
    }
  });
});

describe('EditorWelcome · 三语', () => {
  it.each([
    ['en', 'No file open', 'Open Folder', 'Show All Commands'],
    ['ko', '열린 파일 없음', '폴더 열기', '모든 명령 표시'],
  ] as const)('%s', (locale, title, open, cmds) => {
    act(() => {
      setLocale(locale);
      notifyLocaleChange();
    });
    const { container } = render(<EditorWelcome />);
    expect(container.textContent).toContain(title);
    expect(container.textContent).toContain(open);
    expect(container.textContent).toContain(cmds);
  });
});
