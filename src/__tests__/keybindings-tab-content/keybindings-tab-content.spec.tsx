// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, cleanup, act } from '@testing-library/react';
import {
  KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS,
  KeybindingsTabContent,
  buildCommandSearchHaystack,
  buildKeybindingDisplayCommands,
  groupByCategory,
  selectVisibleKeybindingCommands,
  type DisplayCommand,
} from '../../plugins/settings/KeybindingsTabContent';
import { coApp } from '../../plugins/co-app';
import { CommandRegistry } from '../../plugins/registries/CommandRegistry';
import { useKeybindingsStore } from '../../plugins/keybindings/keybindings-store';
import { selectShadowedBindings } from '../../plugins/command-palette/useCommandHotkeys';
import { getLocale, setLocale, t } from '@/i18n';
import { focusPanelContent } from '@/shell/dock/panel-focus';
import { RECORDING_KEYS_ATTR } from '@/lib/context-menu-key';

const announceMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/announce', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/announce')>()),
  announce: announceMock,
}));

beforeEach(() => {
  (coApp as { commands: CommandRegistry }).commands = new CommandRegistry();
  useKeybindingsStore.setState({ overrides: {} });
});

afterEach(() => cleanup());

describe('KeybindingsTabContent — 列表', () => {
  it('搜索框 placeholder label 复用,aria-label 与 placeholder 不重复查 catalog', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/KeybindingsTabContent.tsx'),
      'utf8',
    );

    expect(src).toContain('const searchPlaceholderLabel = t(');
    expect(src).toContain('aria-label={searchPlaceholderLabel}');
    expect(src).toContain('placeholder={searchPlaceholderLabel}');
    expect(src).not.toContain("aria-label={t('keybindings.search_placeholder')}");
    expect(src).not.toContain("placeholder={t('keybindings.search_placeholder')}");
  });

  it('行内固定 label 在 render 内复用,不随每个命令重复查 catalog', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/KeybindingsTabContent.tsx'),
      'utf8',
    );

    expect(src).toContain("const unboundLabel = t('keybindings.unbound');");
    expect(src).toContain("const editHotkeyLabel = t('keybindings.edit_hotkey');");
    expect(src).toContain('{unboundLabel}');
    expect(src).toContain('title={editHotkeyLabel}');
    expect(src).toContain(': unboundLabel,');
    expect(src).not.toContain("{t('keybindings.unbound')}");
    expect(src).not.toContain("title={t('keybindings.edit_hotkey')}");
    expect(src).not.toContain("cmd.hotkey ?? t('keybindings.unbound')");
  });

  it('行按钮 icon 预创建,不随每个命令重复创建 svg element', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/plugins/settings/KeybindingsTabContent.tsx'),
      'utf8',
    );

    expect(src).toContain('const EDIT_HOTKEY_ICON = (');
    expect(src).toMatch(/^const RESET_HOTKEY_ICON = \(?</m);
    expect(src).toContain('{EDIT_HOTKEY_ICON}');
    expect(src).toContain('{RESET_HOTKEY_ICON}');
  });

  it('一条命令都没注册 → 「暂无命令」', () => {
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('暂无命令');
  });

  // 对齐 VSCode 键盘快捷方式编辑器:列出全部命令,无默认快捷键的显示「未绑定」并可直接录键。
  it('无默认快捷键的命令也列出:显示「未绑定」+ 编辑按钮可录键', () => {
    coApp.commands.register({ id: 'a', title: 'Plain Cmd', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    const row = Array.from(container.querySelectorAll('li')).find((li) =>
      li.textContent?.includes('Plain Cmd'),
    );
    expect(row).toBeDefined();
    expect(row!.textContent).toContain('未绑定');
    const edit = row!.querySelector<HTMLButtonElement>('button[aria-label*="编辑"]')!;
    fireEvent.click(edit);
    expect(document.querySelector('.wm-modal-content')).not.toBeNull();
  });

  it('有 hotkey 的命令 → 列出 + 显示 hotkey 切片', () => {
    coApp.commands.register({
      id: 'a',
      title: 'Save',
      hotkey: 'mod+s',
      category: 'Editor',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('Save');
    expect(container.textContent).toContain('Editor');
    // KeyCap 切片含 S 字符
    expect(container.textContent).toMatch(/S/);
  });

  // 升级前已存的 override 落在 Quick Open / 命令面板保留键(⌘P / ⌘⇧P)上:分发忽略,行内须标注「未生效」,否则用户不知其失效。
  it('effective hotkey 为保留键 → 行内标注未生效', () => {
    coApp.commands.register({ id: 'res', title: 'Reserved Cmd', hotkey: 'mod+k', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { res: 'mod+p' } });
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('与快速打开 / 命令面板保留键冲突，未生效');
  });

  // a11y(A76,A75 同族):多命令行的编辑/重置按钮可访问名须含命令名以区分(否则全读「编辑快捷键」)。
  it('a11y · 编辑按钮 aria-label 含命令名(多行可区分)', () => {
    coApp.commands.register({
      id: 'save',
      title: 'Save',
      hotkey: 'mod+s',
      category: 'X',
      fn: vi.fn(),
    });
    coApp.commands.register({
      id: 'open',
      title: 'Open',
      hotkey: 'mod+o',
      category: 'X',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const editLabels = Array.from(container.querySelectorAll('button'))
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter((l) => l.includes('编辑'));
    expect(editLabels.some((l) => l.includes('Save'))).toBe(true);
    expect(editLabels.some((l) => l.includes('Open'))).toBe(true);
  });

  it('category 缺 → 归「其他」分组', () => {
    coApp.commands.register({
      id: 'misc',
      title: 'Misc',
      hotkey: 'mod+m',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    expect(
      Array.from(container.querySelectorAll('h3')).map((h) => h.textContent),
    ).toContain('其他');
  });

  it('同 category 内按 title 字母序', () => {
    coApp.commands.register({
      id: 'b',
      title: 'Beta',
      hotkey: 'mod+b',
      category: 'X',
      fn: vi.fn(),
    });
    coApp.commands.register({
      id: 'a',
      title: 'Alpha',
      hotkey: 'mod+a',
      category: 'X',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const items = container.querySelectorAll('li');
    expect(items[0]!.textContent).toContain('Alpha');
    expect(items[1]!.textContent).toContain('Beta');
  });
});

describe('KeybindingsTabContent — 搜索', () => {
  it('已小写搜索 haystack 源不调用 toLowerCase', () => {
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(buildCommandSearchHaystack('save', 'file', 'cmd.save', 'mod+s')).toBe(
        'save file cmd.save mod+s',
      );
      expect(
        lowerSpy.mock.contexts.some(
          (ctx) => String(ctx) === 'save file cmd.save mod+s',
        ),
      ).toBe(false);
      expect(buildCommandSearchHaystack('Save', 'File', 'CMD.Save', 'MOD+S')).toBe(
        'save file cmd.save mod+s',
      );
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('空 query 且全部命令可见时复用输入引用,不做 query lowercase', () => {
    const commands = [
      {
        cmd: {
          id: 'a',
          title: 'Save',
          hotkey: 'mod+s',
          fn: vi.fn(),
        },
        displayTitle: 'Save',
        displayCategory: '',
        effectiveHotkey: 'mod+s',
        hotkeyParts: ['⌘', 'S'],
        isOverridden: false,
        searchHaystack: 'save a mod+s',
      },
    ] satisfies readonly DisplayCommand[];
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(selectVisibleKeybindingCommands(commands, '')).toBe(commands);
      expect(lowerSpy).not.toHaveBeenCalled();
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('小写 query 搜索不调用 toLowerCase', () => {
    const commands = [
      {
        cmd: {
          id: 'a',
          title: 'Save',
          hotkey: 'mod+s',
          fn: vi.fn(),
        },
        displayTitle: 'Save',
        displayCategory: '',
        effectiveHotkey: 'mod+s',
        hotkeyParts: ['⌘', 'S'],
        isOverridden: false,
        searchHaystack: 'save a mod+s',
      },
    ] satisfies readonly DisplayCommand[];
    const lowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    try {
      expect(selectVisibleKeybindingCommands(commands, 'save')).toEqual([
        commands[0],
      ]);
      expect(
        lowerSpy.mock.contexts.some((ctx) => String(ctx) === 'save'),
      ).toBe(false);
      expect(selectVisibleKeybindingCommands(commands, 'SAVE')).toEqual([
        commands[0],
      ]);
    } finally {
      lowerSpy.mockRestore();
    }
  });

  it('空 query 时无 hotkey 命令同样可见(列出全部命令,复用输入引用)', () => {
    const visible = {
      cmd: {
        id: 'a',
        title: 'Save',
        hotkey: 'mod+s',
        fn: vi.fn(),
      },
      displayTitle: 'Save',
      displayCategory: '',
      effectiveHotkey: 'mod+s',
      hotkeyParts: ['⌘', 'S'],
      isOverridden: false,
      searchHaystack: 'save a mod+s',
    } satisfies DisplayCommand;
    const hidden = {
      cmd: {
        id: 'b',
        title: 'No Hotkey',
        fn: vi.fn(),
      },
      displayTitle: 'No Hotkey',
      displayCategory: '',
      effectiveHotkey: undefined,
      hotkeyParts: [],
      isOverridden: false,
      searchHaystack: 'no hotkey b',
    } satisfies DisplayCommand;
    const commands = [visible, hidden] satisfies readonly DisplayCommand[];

    expect(selectVisibleKeybindingCommands(commands, '')).toBe(commands);
    expect(selectVisibleKeybindingCommands(commands, 'no hotkey')).toEqual([hidden]);
  });

  it('单个分组单个命令时走快路径,不构造 Map 且不调用 sort', () => {
    const commands = [
      {
        cmd: {
          id: 'a',
          title: 'Save',
          hotkey: 'mod+s',
          fn: vi.fn(),
        },
        displayTitle: 'Save',
        displayCategory: 'Editor',
        effectiveHotkey: 'mod+s',
        hotkeyParts: ['⌘', 'S'],
        isOverridden: false,
        searchHaystack: 'save editor a mod+s',
      },
    ] satisfies readonly DisplayCommand[];
    const mapGetSpy = vi.spyOn(Map.prototype, 'get');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    try {
      const buckets = groupByCategory(commands, '其他');
      expect(buckets).toHaveLength(1);
      expect(buckets[0]?.items).toBe(commands);
      expect(mapGetSpy).not.toHaveBeenCalled();
      expect(sortSpy).not.toHaveBeenCalled();
    } finally {
      mapGetSpy.mockRestore();
      sortSpy.mockRestore();
    }
  });

  it('空命令分组 → 稳定空 buckets,不构造 Map', () => {
    const mapGetSpy = vi.spyOn(Map.prototype, 'get');

    try {
      expect(groupByCategory([], '其他')).toEqual([]);
      expect(groupByCategory([], '其他')).toBe(groupByCategory([], 'Other'));
      expect(mapGetSpy).not.toHaveBeenCalled();
    } finally {
      mapGetSpy.mockRestore();
    }
  });

  it('query 过滤 title 大小写不敏感', () => {
    coApp.commands.register({
      id: 'a',
      title: 'Save File',
      hotkey: 'mod+s',
      fn: vi.fn(),
    });
    coApp.commands.register({
      id: 'b',
      title: 'Open File',
      hotkey: 'mod+o',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'save' } });
    expect(container.textContent).toContain('Save File');
    expect(container.textContent).not.toContain('Open File');
  });

  it('过滤后无匹配 → 「无匹配命令」', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(container.textContent).toContain('无匹配命令');
    // 播报经常驻播报区(见「搜索结果播报」),可见空态本身不是 live region:与内容同次出现的 live region 多数读屏不播。
    expect(container.querySelector('[role=status], [role=alert], [aria-live]')).toBeNull();
  });

  it('搜索文本含平台格式化后的快捷键:非 mac 可搜 ctrl+t / Ctrl;mac 可搜 ⌘ / cmd', () => {
    const cmds = [{ id: 'term.new', title: 'New Terminal', hotkey: 'mod+t', fn: vi.fn() }];
    const tk = (_k: string | undefined, fallback: string): string => fallback;
    const [other] = buildKeybindingDisplayCommands(cmds, tk, {}, 'other');
    const [mac] = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(selectVisibleKeybindingCommands([other!], 'ctrl+t')).toHaveLength(1);
    expect(selectVisibleKeybindingCommands([other!], 'Ctrl')).toHaveLength(1);
    expect(selectVisibleKeybindingCommands([mac!], '⌘')).toHaveLength(1);
    expect(selectVisibleKeybindingCommands([mac!], 'cmd+t', 'mac')).toHaveLength(1);
    expect(selectVisibleKeybindingCommands([mac!], '⌘t')).toHaveLength(1);
    // 原始串仍可搜
    expect(selectVisibleKeybindingCommands([mac!], 'mod+t', 'mac')).toHaveLength(1);
    // 不误命中别的平台修饰键名
    expect(selectVisibleKeybindingCommands([other!], 'cmd')).toHaveLength(0);
  });

  it('修饰键按常规顺序输入在两个平台都能搜到(注册串段序为 shift+mod+enter)', () => {
    const cmds = [{ id: 'z', title: 'Zoom', hotkey: 'shift+mod+enter', fn: vi.fn() }];
    const tk = (_k: string | undefined, fallback: string): string => fallback;
    const [other] = buildKeybindingDisplayCommands(cmds, tk, {}, 'other');
    const [mac] = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(selectVisibleKeybindingCommands([other!], 'ctrl+shift+enter')).toHaveLength(1);
    expect(selectVisibleKeybindingCommands([mac!], 'cmd+shift+enter', 'mac')).toHaveLength(1);
  });

  it('界面搜索框输入 ctrl+t(jsdom 非 mac)能搜到 mod+t 命令', () => {
    coApp.commands.register({ id: 'a', title: 'New Terminal', hotkey: 'mod+t', fn: vi.fn() });
    coApp.commands.register({ id: 'b', title: 'Open File', hotkey: 'mod+o', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ctrl+t' } });
    expect(container.textContent).toContain('New Terminal');
    expect(container.textContent).not.toContain('Open File');
  });

  it('query 匹配 hotkey', () => {
    coApp.commands.register({
      id: 'a',
      title: 'Save',
      hotkey: 'mod+shift+x',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'shift' } });
    expect(container.textContent).toContain('Save');
  });
});

describe('KeybindingsTabContent — override', () => {
  it('未 override → reset 按钮宽时 invisible 占位、列表窄(@max-md)时 hidden 不占宽', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const resetBtn = container.querySelector(
      'button[aria-label*="恢复默认"]',
    ) as HTMLButtonElement;
    expect(resetBtn.className).toContain('invisible');
    expect(resetBtn.className).toContain('@max-md:hidden');
  });

  it('已 override → reset 可见 + 点击调 store.reset', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    const resetBtn = container.querySelector(
      'button[aria-label*="恢复默认"]',
    ) as HTMLButtonElement;
    expect(resetBtn.className).not.toContain('invisible');
    expect(resetBtn.className).not.toContain('hidden');
    fireEvent.click(resetBtn);
    expect(useKeybindingsStore.getState().overrides.a).toBeUndefined();
  });

  it('reset 按钮提示显示格式化后的默认快捷键(与 tooltip / 命令面板同一 formatHotkey 字符串形式),不是原始串', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'shift+mod+enter', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    const resetBtn = container.querySelector(
      'button[aria-label*="恢复默认"]',
    ) as HTMLButtonElement;
    // jsdom = 非 mac 平台
    expect(resetBtn.title).toContain('Ctrl+Shift+Enter'); // 修饰键固定顺序,与注册段序无关
    expect(resetBtn.title).not.toContain('Ctrl Shift Enter');
    expect(resetBtn.title).not.toContain('shift+mod+enter');
  });

  it('显式 unbind 空字符串 → hotkey 显「未绑定」', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    useKeybindingsStore.setState({ overrides: { a: '' } });
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('未绑定');
  });

  // 打磨 R3:删除组件内多余的第二个 overrides 裸订阅后,保留的单订阅必须仍能在
  // 挂载后 live setHotkey/reset 时触发重渲(reset 按钮可见性)。
  it('挂载后 live override(setHotkey)→ 组件重渲,reset 按钮变可见', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const resetBtn0 = container.querySelector(
      'button[aria-label*="恢复默认"]',
    ) as HTMLButtonElement;
    expect(resetBtn0.className).toContain('invisible');

    act(() => {
      useKeybindingsStore.getState().setHotkey('a', 'mod+x');
    });

    const resetBtn1 = container.querySelector(
      'button[aria-label*="恢复默认"]',
    ) as HTMLButtonElement;
    expect(resetBtn1.className).not.toContain('invisible');
  });
});

describe('KeybindingsTabContent — 编辑 Modal', () => {
  it('点编辑按钮 → 弹出 Modal,onSave 调 store.setHotkey', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const editBtn = container.querySelector(
      'button[aria-label*="编辑"]',
    ) as HTMLButtonElement;
    fireEvent.click(editBtn);
    expect(document.querySelector('.wm-modal-content')).not.toBeNull();

    // 模拟用户按下新组合。R16:eventToCombo 平台感知,jsdom(detectPlatform()='other')下
    // 'mod' 主修饰键 = Ctrl,故用 ctrlKey → 编成 'mod+k'。
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'k',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const saveBtn = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button'),
    ).find((b) => b.textContent === '保存')!;
    fireEvent.click(saveBtn);
    expect(useKeybindingsStore.getState().overrides.a).toBe('mod+k');
  });
});

describe('race(R50) — 编辑弹窗打开期间命令被移除', () => {
  it('插件 reload/disable 移除命令 → 自动关闭弹窗,不写 override 到已不存在命令', () => {
    const disp = coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    const { container } = render(<KeybindingsTabContent />);
    const editBtn = container.querySelector(
      'button[aria-label*="编辑"]',
    ) as HTMLButtonElement;
    fireEvent.click(editBtn);
    expect(document.querySelector('.wm-modal-content')).not.toBeNull();

    // 弹窗打开期间插件 reload/disable 把命令移出 registry。
    act(() => {
      disp.dispose();
    });

    // R50:命令从 allCommands 消失 → 弹窗自动关闭,不会对已不存在的命令写 override。
    expect(document.querySelector('.wm-modal-content')).toBeNull();
    expect(useKeybindingsStore.getState().overrides.a).toBeUndefined();
  });
});

describe('KeybindingsTabContent — overrides 让 unbound 命令也显示', () => {
  it('原本无 hotkey + override 加了一个 → 列表里显示', () => {
    coApp.commands.register({ id: 'a', title: 'A', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('A');
  });
});

describe('KeybindingsTabContent — registry 订阅', () => {
  it('后注册命令立即出现', () => {
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('暂无');

    act(() => {
      coApp.commands.register({
        id: 'late',
        title: 'Late',
        hotkey: 'mod+l',
        fn: vi.fn(),
      });
    });
    expect(container.textContent).toContain('Late');
  });
});

describe('KeybindingsTabContent — 计数', () => {
  it('统计「共 N 个命令,M 个已绑定」(按生效快捷键计;解绑的不算已绑定)', () => {
    coApp.commands.register({
      id: 'a',
      title: 'A',
      hotkey: 'mod+a',
      fn: vi.fn(),
    });
    coApp.commands.register({
      id: 'b',
      title: 'B',
      hotkey: 'mod+b',
      fn: vi.fn(),
    });
    coApp.commands.register({ id: 'c', title: 'C', fn: vi.fn() });
    coApp.commands.register({ id: 'd', title: 'D', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { b: '', c: 'mod+c' } });
    const { container } = render(<KeybindingsTabContent />);
    expect(container.textContent).toContain('共 4 个命令，2 个已绑定');
  });

  // 窄宽(ko 640)下命令面板键帽 ⇧⌘ 与 P 不得被拆到两行:键帽组整体不换行。
  it('命令面板提示的键帽组 inline-flex + whitespace-nowrap', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    const caps = container.querySelector('[data-testid="keybindings-palette-keys"]')!;
    expect(caps.className).toContain('inline-flex');
    expect(caps.className).toContain('whitespace-nowrap');
    expect(caps.querySelectorAll('.wm-keycap').length).toBeGreaterThanOrEqual(2);
  });
});

// a11y:VSCode keybindingsEditor renderKeybindingsEntries 每次过滤(输入经 delayedFiltering 300ms)都
// accessibilityService.alert(「显示 N 个…」),并写进常驻 aria-live=assertive 元素。这里经 src/lib/announce.ts 常驻播报区播报。
describe('KeybindingsTabContent — 搜索结果播报(对齐 VSCode keybindingsEditor)', () => {
  beforeEach(() => {
    announceMock.mockClear();
    vi.useFakeTimers();
    coApp.commands.register({ id: 'file.save', title: 'Save File', hotkey: 'mod+s', fn: vi.fn() });
    coApp.commands.register({ id: 'file.saveAll', title: 'Save All', fn: vi.fn() });
    coApp.commands.register({ id: 'file.open', title: 'Open File', hotkey: 'mod+o', fn: vi.fn() });
  });
  afterEach(() => vi.useRealTimers());

  const typeQuery = (container: HTMLElement, value: string) => {
    fireEvent.change(container.querySelector('input') as HTMLInputElement, { target: { value } });
  };
  const settle = () => act(() => vi.advanceTimersByTime(KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS));

  it('打开时播报显示的命令数(assertive)', () => {
    render(<KeybindingsTabContent />);
    expect(announceMock).not.toHaveBeenCalled();
    settle();
    expect(announceMock).toHaveBeenCalledTimes(1);
    expect(announceMock.mock.calls[0]![0]).toBe('显示 3 个命令');
    expect(announceMock.mock.calls[0]![1]).toMatchObject({ politeness: 'assertive', doc: document });
  });

  it('输入停下 300ms 后只播一次最终结果;结果数相同但查询变了也再播', () => {
    const { container } = render(<KeybindingsTabContent />);
    settle();
    announceMock.mockClear();
    typeQuery(container, 's');
    act(() => vi.advanceTimersByTime(KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS - 1));
    typeQuery(container, 'sa');
    act(() => vi.advanceTimersByTime(KEYBINDINGS_SEARCH_ANNOUNCE_DELAY_MS - 1));
    typeQuery(container, 'sav');
    expect(announceMock).not.toHaveBeenCalled();
    settle();
    expect(announceMock).toHaveBeenCalledTimes(1);
    expect(announceMock.mock.calls[0]![0]).toBe('显示 2 个命令');
    typeQuery(container, 'save');
    settle();
    expect(announceMock).toHaveBeenCalledTimes(2);
    expect(announceMock.mock.calls[1]![0]).toBe('显示 2 个命令');
  });

  it('无匹配 → 播报可见的「无匹配命令」,可见行不带 live 属性', () => {
    const { container } = render(<KeybindingsTabContent />);
    settle();
    announceMock.mockClear();
    typeQuery(container, 'zzz');
    expect(container.textContent).toContain('无匹配命令');
    expect(container.querySelector('[role=status], [role=alert], [aria-live]')).toBeNull();
    settle();
    expect(announceMock).toHaveBeenCalledTimes(1);
    expect(announceMock.mock.calls[0]![0]).toBe('无匹配命令');
  });

  it('改快捷键而显示结果不变时不播(刻意差异:VSCode 重绘即播)', () => {
    render(<KeybindingsTabContent />);
    settle();
    announceMock.mockClear();
    act(() => useKeybindingsStore.setState({ overrides: { 'file.open': 'mod+shift+o' } }));
    settle();
    expect(announceMock).not.toHaveBeenCalled();
  });

  it('卸载后不再播报待播的结果', () => {
    const { unmount } = render(<KeybindingsTabContent />);
    unmount();
    settle();
    expect(announceMock).not.toHaveBeenCalled();
  });
});

// 与命令面板一致(VSCode 快捷键编辑器同样可按英文命令名搜):本地化界面下搜索文本另含英文原名。
describe('KeybindingsTabContent — 本地化界面可搜英文命令名', () => {
  it('zh:输入「open folder」命中「打开文件夹…」', () => {
    coApp.commands.register({
      id: 'workbench.action.files.openFolder',
      title: 'Open Folder…',
      titleKey: 'commands.file.open_folder.title',
      category: 'File',
      categoryKey: 'commands.file.category',
      hotkey: 'mod+o',
      fn: vi.fn(),
    });
    coApp.commands.register({ id: 'x', title: 'X', titleKey: 'commands.view.show_explorer.title', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'open folder' } });
    expect(container.textContent).toContain('打开文件夹…');
    expect(container.querySelectorAll('li')).toHaveLength(1);
  });
});

describe('KeybindingsTabContent — 按快捷键搜索(对齐 VSCode)', () => {
  const tk = (_k: string | undefined, fallback: string): string => fallback;
  const cmds = [
    { id: 'save', title: 'Save', hotkey: 'mod+s', fn: vi.fn() },
    { id: 'saveAs', title: 'Save As', hotkey: 'mod+shift+s', fn: vi.fn() },
    { id: 'explorer', title: 'Show Explorer', hotkey: 'mod+shift+e', fn: vi.fn() },
    { id: 'clear', title: 'Clear', hotkey: 'mod+k', fn: vi.fn() },
  ];
  const ids = (list: readonly DisplayCommand[]): string[] => list.map((d) => d.cmd.id);

  it('cmd+s 只命中主键为 S 的绑定,不再因子串误中 ⇧⌘E', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd+s', 'mac'))).toEqual(['save', 'saveAs']);
  });

  it('查询的修饰键须都在绑定里(子集),主键精确比对', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd+shift+s', 'mac'))).toEqual(['saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, '⌘+⇧+e', 'mac'))).toEqual(['explorer']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'shift+e', 'mac'))).toEqual(['explorer']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'alt+s', 'mac'))).toEqual([]);
  });

  it('引号包住的查询要求修饰键集合完全相同(VSCode 精确搜索)', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '"cmd+s"', 'mac'))).toEqual(['save']);
  });

  it('非 mac:ctrl+s 只命中 Ctrl+S 与 Ctrl+Shift+S', () => {
    const other = buildKeybindingDisplayCommands(cmds, tk, {}, 'other');
    expect(ids(selectVisibleKeybindingCommands(other, 'ctrl+s', 'other'))).toEqual(['save', 'saveAs']);
  });

  it('前几段不全是修饰键名 → 仍按文本搜索', () => {
    const mac = buildKeybindingDisplayCommands(
      [...cmds, { id: 'a+b', title: 'Plus thing', fn: vi.fn() }],
      tk,
      {},
      'mac',
    );
    expect(ids(selectVisibleKeybindingCommands(mac, 'a+b', 'mac'))).toEqual(['a+b']);
    // 输入未完成(主键段为空)→ 文本搜索:命中所有含 cmd+ 的快捷键
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd+', 'mac'))).toEqual(['save', 'saveAs', 'explorer', 'clear']);
  });

  // VSCode keybindingsEditorModel.filterByText:先去首尾引号再匹配,引号 = 键位精确匹配(无修饰单键同样)。
  it('引号包住的无修饰单键(`"f5"` / `"f10"`)按键位精确匹配:只命中无修饰的那一条', () => {
    const fkeys = [
      { id: 'continue', title: 'Continue', hotkey: 'f5', fn: vi.fn() },
      { id: 'stop', title: 'Stop', hotkey: 'shift+f5', fn: vi.fn() },
      { id: 'stepOver', title: 'Step Over', hotkey: 'f10', fn: vi.fn() },
      { id: 'stepOut', title: 'Step Out', hotkey: 'shift+f11', fn: vi.fn() },
    ];
    for (const platform of ['mac', 'other'] as const) {
      const list = buildKeybindingDisplayCommands(fkeys, tk, {}, platform);
      expect(ids(selectVisibleKeybindingCommands(list, '"f5"', platform))).toEqual(['continue']);
      expect(ids(selectVisibleKeybindingCommands(list, '"F10"', platform))).toEqual(['stepOver']);
      expect(ids(selectVisibleKeybindingCommands(list, '"shift+f5"', platform))).toEqual(['stop']);
      expect(ids(selectVisibleKeybindingCommands(list, '"f11"', platform))).toEqual([]);
    }
  });

  it('引号查询无法解析为键位 → 按去引号后的文本匹配', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '"save as"', 'mac'))).toEqual(['saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, '"show explorer"', 'mac'))).toEqual(['explorer']);
  });

  // VSCode filterByText:开头 / 结尾的引号各自去掉,两端都有才是精确匹配 —— 引号查询写到一半不该清空列表。
  it('只有开头(或结尾)引号 → 去掉引号按普通查询(`"cmd+s` ≡ `cmd+s`、`"save` ≡ `save`)', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '"cmd+s', 'mac'))).toEqual(['save', 'saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd+s"', 'mac'))).toEqual(['save', 'saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, '"save', 'mac'))).toEqual(['save', 'saveAs']);
    // 只有引号:非空查询、去引号后什么也匹配不上 → 无结果(VSCode 同),不是列出全部
    for (const q of ['"', '""', '" "']) expect([q, ids(selectVisibleKeybindingCommands(mac, q, 'mac'))]).toEqual([q, []]);
  });

  // VSCode KeybindingItemMatches.matches:整串不中时按空格拆词,每个词都命中即可(与词序无关)。
  it('多个词的文本查询与词序无关(`explorer show` 命中 Show Explorer;有一个词不中 → 不命中)', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, 'explorer show', 'mac'))).toEqual(['explorer']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'as  save', 'mac'))).toEqual(['saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'explorer zzz', 'mac'))).toEqual([]);
  });

  // VSCode matchPart:每个词各自比对修饰键,只有修饰键词也算命中、与顺序无关 —— 按 shift+cmd+s 的顺序键入时列表不该中途清空。
  it('只写修饰键的查询与书写顺序 / 分隔符无关(shift+cmd ≡ cmd+shift ≡ ⌘⇧ ≡ shift cmd)', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    for (const q of ['cmd+shift', 'shift+cmd', 'shift+cmd+', '⌘⇧', '⇧⌘', 'shift cmd', 'cmd shift']) {
      expect([q, ids(selectVisibleKeybindingCommands(mac, q, 'mac'))]).toEqual([q, ['saveAs', 'explorer']]);
    }
    const other = buildKeybindingDisplayCommands(cmds, tk, {}, 'other');
    for (const q of ['ctrl+shift', 'shift+ctrl', 'ctrl shift', 'shift ctrl']) {
      expect([q, ids(selectVisibleKeybindingCommands(other, q, 'other'))]).toEqual([q, ['saveAs', 'explorer']]);
    }
    expect(ids(selectVisibleKeybindingCommands(mac, 'alt+cmd', 'mac'))).toEqual([]);
  });

  // VSCode matchesKeyCode:非引号查询、词与键名都多于 1 个字符 → 连续子串;单字符 / 引号查询仍要求相等。
  it('多字符主键没写完也命中(`cmd+ent` 命中 ⌘Enter);引号查询与单字符键仍精确', () => {
    const list = [
      { id: 'run', title: 'Run', hotkey: 'mod+enter', fn: vi.fn() },
      { id: 'e', title: 'Explorer', hotkey: 'mod+e', fn: vi.fn() },
      { id: 'up', title: 'Up', hotkey: 'mod+arrowup', fn: vi.fn() },
    ];
    for (const [platform, mod] of [['mac', 'cmd'], ['other', 'ctrl']] as const) {
      const built = buildKeybindingDisplayCommands(list, tk, {}, platform);
      expect(ids(selectVisibleKeybindingCommands(built, `${mod}+ent`, platform))).toEqual(['run']);
      expect(ids(selectVisibleKeybindingCommands(built, `${mod}+enter`, platform))).toEqual(['run']);
      expect(ids(selectVisibleKeybindingCommands(built, `${mod}+arrow`, platform))).toEqual(['up']);
      expect(ids(selectVisibleKeybindingCommands(built, `${mod}+e`, platform))).toEqual(['e']);
      expect(ids(selectVisibleKeybindingCommands(built, `"${mod}+ent"`, platform))).toEqual([]);
    }
    // 别名写完整不比写一半少:`down` 归一成 arrowdown,原词 down 仍命中 pagedown(VSCode 拿原词比键名)
    const arrows = buildKeybindingDisplayCommands(
      [
        { id: 'down', title: 'D', hotkey: 'mod+down', fn: vi.fn() },
        { id: 'pgdn', title: 'P', hotkey: 'mod+pagedown', fn: vi.fn() },
        { id: 'space', title: 'S', hotkey: 'mod+space', fn: vi.fn() },
        { id: 'back', title: 'B', hotkey: 'mod+backspace', fn: vi.fn() },
      ],
      tk,
      {},
      'mac',
    );
    expect(ids(selectVisibleKeybindingCommands(arrows, 'cmd+dow', 'mac'))).toEqual(['down', 'pgdn']);
    expect(ids(selectVisibleKeybindingCommands(arrows, 'cmd+down', 'mac'))).toEqual(['down', 'pgdn']);
    expect(ids(selectVisibleKeybindingCommands(arrows, 'cmd+space', 'mac'))).toEqual(['space', 'back']);
    // 键帽符号是单个字符 → 须相等
    expect(ids(selectVisibleKeybindingCommands(arrows, '⌘␣', 'mac'))).toEqual(['space']);
    expect(ids(selectVisibleKeybindingCommands(arrows, '⌘↓', 'mac'))).toEqual(['down']);
  });

  // 第 189 轮:单个词只有是合法键名(单个字符 / fN / 命名键)才当键位,否则(`"save"`)与多词一样按文本匹配。
  it('引号单个词不是键名 → 按文本匹配;是键名(`"a"` / `"f5"` / `"escape"` / `"space"`)仍按键位精确匹配', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '"save"', 'mac'))).toEqual(['save', 'saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, '"explorer"', 'mac'))).toEqual(['explorer']);
    const keys = [
      { id: 'a', title: 'Alpha f5 escape space', hotkey: 'a', fn: vi.fn() },
      { id: 'f5', title: 'Run', hotkey: 'f5', fn: vi.fn() },
      { id: 'esc', title: 'Cancel', hotkey: 'escape', fn: vi.fn() },
      { id: 'space', title: 'Toggle', hotkey: 'space', fn: vi.fn() },
      { id: 'cmdA', title: 'Select All', hotkey: 'mod+a', fn: vi.fn() },
    ];
    const list = buildKeybindingDisplayCommands(keys, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(list, '"a"', 'mac'))).toEqual(['a']);
    expect(ids(selectVisibleKeybindingCommands(list, '"f5"', 'mac'))).toEqual(['f5']);
    expect(ids(selectVisibleKeybindingCommands(list, '"escape"', 'mac'))).toEqual(['esc']);
    expect(ids(selectVisibleKeybindingCommands(list, '"esc"', 'mac'))).toEqual(['esc']);
    expect(ids(selectVisibleKeybindingCommands(list, '"space"', 'mac'))).toEqual(['space']);
    // 录到的少见命名键(不在键名表)仍能按键位命中(「显示相同的快捷键」写出的引号查询)
    const media = buildKeybindingDisplayCommands(
      [{ id: 'play', title: 'Play', hotkey: 'mediaplaypause', fn: vi.fn() }],
      tk,
      {},
      'mac',
    );
    expect(ids(selectVisibleKeybindingCommands(media, '"mediaplaypause"', 'mac'))).toEqual(['play']);
  });
});

describe('KeybindingsTabContent — 搜索框 Esc(对齐 VSCode)', () => {
  it('有内容时 Esc 清空且不冒泡;空时不拦截', () => {
    coApp.commands.register({ id: 'a', title: 'New Terminal', hotkey: 'mod+t', fn: vi.fn() });
    const outer = vi.fn();
    const { container } = render(
      <div onKeyDown={outer}>
        <KeybindingsTabContent />
      </div>,
    );
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    expect(container.textContent).toContain('New Terminal');
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it('输入法组字中的 Esc 不清空', () => {
    const { container } = render(<KeybindingsTabContent />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ㅎ' } });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(input.value).toBe('ㅎ');
  });
});

// VSCode KeybindingsEditor.focus() 聚焦它自己的搜索框(KeybindingsSearchWidget),不是设置编辑器的搜索框。
describe('KeybindingsTabContent — 回到设置面板时的焦点落点', () => {
  it('F6 / ⇧F6 / 点 dock tab(focusPanelContent)→ 快捷键搜索框,不是其上方的「搜索设置」框', () => {
    const { container } = render(
      <div>
        <input data-x="settings-search" />
        <KeybindingsTabContent />
      </div>,
    );
    const panel = { id: 'settings', view: { content: { element: container } } };
    expect(focusPanelContent({ id: 'settings', group: { panels: [panel] } } as never)).toBe(true);
    const search = container.querySelectorAll('input')[1];
    expect(search?.getAttribute('aria-label')).toBe(t('keybindings.search_placeholder'));
    expect(document.activeElement).toBe(search);
  });
});

// VSCode KeybindingItemMatches:查询按空格 / `+` 拆词,修饰键词与键位的修饰键逐个比对(无序);键帽上紧贴的 mac 修饰键符号
// 同样拆开,主键可写键帽符号(列表画 ⇥,VSCode 键名 Tab)。
describe('KeybindingsTabContent — 符号写法的快捷键搜索', () => {
  const tk = (_k: string | undefined, fallback: string): string => fallback;
  const cmds = [
    { id: 'palette', title: 'Show All Commands', hotkey: 'mod+shift+p', fn: vi.fn() },
    { id: 'quickOpen', title: 'Go to File', hotkey: 'mod+p', fn: vi.fn() },
    { id: 'nextEditor', title: 'Next Editor', hotkey: 'ctrl+tab', fn: vi.fn() },
    { id: 'prevEditor', title: 'Previous Editor', hotkey: 'ctrl+shift+tab', fn: vi.fn() },
  ];
  const ids = (list: readonly DisplayCommand[]): string[] => list.map((d) => d.cmd.id);

  it('mac:⌘⇧P 与 ⇧⌘P 同样命中(修饰键无序),⌘P 命中两条', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '⌘⇧P', 'mac'))).toEqual(['palette']);
    expect(ids(selectVisibleKeybindingCommands(mac, '⇧⌘P', 'mac'))).toEqual(['palette']);
    expect(ids(selectVisibleKeybindingCommands(mac, '⌘ ⇧ p', 'mac'))).toEqual(['palette']);
    expect(ids(selectVisibleKeybindingCommands(mac, '⌘P', 'mac'))).toEqual(['palette', 'quickOpen']);
    expect(ids(selectVisibleKeybindingCommands(mac, '"⌘P"', 'mac'))).toEqual(['quickOpen']);
  });

  it('mac:⌃Tab / ⌃⇥ / ctrl+⇥ / ctrl+tab 都命中显示为 ⌃⇥ 的绑定', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    for (const q of ['⌃Tab', '⌃⇥', 'ctrl+⇥', 'ctrl+tab', 'control+Tab']) {
      expect(ids(selectVisibleKeybindingCommands(mac, q, 'mac'))).toEqual(['nextEditor', 'prevEditor']);
    }
    expect(ids(selectVisibleKeybindingCommands(mac, '"⌃⇥"', 'mac'))).toEqual(['nextEditor']);
    expect(ids(selectVisibleKeybindingCommands(mac, '⇧⌃⇥', 'mac'))).toEqual(['prevEditor']);
  });

  it('非 mac:键帽 Meta 名 Windows / Super(及旧写法 Win)按修饰键认作 cmd', () => {
    const other = buildKeybindingDisplayCommands(
      [...cmds, { id: 'metaK', title: 'Meta K', hotkey: 'cmd+shift+k', fn: vi.fn() }],
      tk,
      {},
      'other',
    );
    for (const q of ['windows+shift+k', 'Super+Shift+K', 'shift+win+k']) {
      expect(ids(selectVisibleKeybindingCommands(other, q, 'other'))).toEqual(['metaK']);
    }
  });

  it('只有修饰键符号 / 非修饰键前缀 → 仍按文本搜索', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, '⇧⌘', 'mac'))).toEqual(['palette']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'next editor', 'mac'))).toEqual(['nextEditor']);
  });
});

// VSCode 键盘快捷方式编辑器「录制按键」(keybindings.editor.recordSearchKeys,mac ⌥⌘K / 其它 Alt+K;KeybindingsSearchWidget
// recordEnter + quoteRecordedKeys):开着时搜索框按下的组合写成引号精确查询,Esc 退出录制。
describe('KeybindingsTabContent — 录制按键搜索', () => {
  function setup() {
    coApp.commands.register({ id: 'palette', title: 'Show All Commands', hotkey: 'mod+shift+p', fn: vi.fn() });
    coApp.commands.register({ id: 'quickOpen', title: 'Go to File', hotkey: 'mod+p', fn: vi.fn() });
    coApp.commands.register({ id: 'next', title: 'Next Editor', hotkey: 'ctrl+tab', fn: vi.fn() });
    const outer = vi.fn();
    const utils = render(
      <div onKeyDown={outer}>
        <KeybindingsTabContent />
      </div>,
    );
    const input = utils.container.querySelector('input') as HTMLInputElement;
    const toggle = utils.container.querySelector('button[aria-label="录制按键"]') as HTMLButtonElement;
    return { ...utils, input, toggle, outer };
  }
  const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-keybinding-row]')).map((li) => li.getAttribute('data-keybinding-row'));

  it('切换按钮(aria-pressed)开启录制;按下的组合写成精确查询并过滤,不进文字、不冒泡触发命令', () => {
    const { container, input, toggle, outer } = setup();
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.getAttribute('title')).toBe('录制按键 (Alt+K)');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(container.textContent).toContain('正在录制按键');
    expect(input.getAttribute('placeholder')).toBe('正在录制按键。按 Esc 退出');

    // jsdom 非 mac:Ctrl = mod
    const ev = fireEvent.keyDown(input, { key: 'p', code: 'KeyP', ctrlKey: true });
    expect(ev).toBe(false); // preventDefault
    expect(outer).not.toHaveBeenCalled();
    expect(input.value).toBe('"ctrl+p"');
    expect(rows(container)).toEqual(['quickOpen']);

    fireEvent.keyDown(input, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    expect(input.value).toBe('"ctrl+shift+p"');
    expect(rows(container)).toEqual(['palette']);

    // 单独的修饰键不改查询;录制中键入的文字不进输入框
    fireEvent.keyDown(input, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    fireEvent.change(input, { target: { value: 'typed' } });
    expect(input.value).toBe('"ctrl+shift+p"');

    // 带修饰的 Tab 照录;无修饰的 Tab 放行(焦点移动)
    fireEvent.keyDown(input, { key: 'Tab', code: 'Tab', ctrlKey: true });
    expect(input.value).toBe('"ctrl+tab"');
    expect(rows(container)).toEqual(['next']);
    expect(fireEvent.keyDown(input, { key: 'Tab', code: 'Tab' })).toBe(true);
    expect(input.value).toBe('"ctrl+tab"');
  });

  it('录制中搜索框带「正在录制按键」标记(mac ⇧F10 编辑菜单入口据此让行,⇧F10 录成查询);退出录制即去掉', () => {
    const { input, toggle } = setup();
    expect(input.hasAttribute(RECORDING_KEYS_ATTR)).toBe(false);
    fireEvent.click(toggle);
    expect(input.hasAttribute(RECORDING_KEYS_ATTR)).toBe(true);
    fireEvent.keyDown(input, { key: 'F10', code: 'F10', shiftKey: true });
    expect(input.value).toBe('"shift+f10"');
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(input.hasAttribute(RECORDING_KEYS_ATTR)).toBe(false);
  });

  it('Esc 退出录制并保留查询;之后恢复文字输入与 Esc 清空', () => {
    const { input, toggle, outer } = setup();
    fireEvent.click(toggle);
    fireEvent.keyDown(input, { key: 'p', code: 'KeyP', ctrlKey: true });
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(input.value).toBe('"ctrl+p"');
    expect(outer).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'next' } });
    expect(input.value).toBe('next');
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(input.value).toBe('');
  });

  it('带修饰的 Esc 照常录成查询、不退出录制(VSCode equals(KeyCode.Escape) 只认无修饰)', () => {
    const { input, toggle } = setup();
    fireEvent.click(toggle);
    expect(fireEvent.keyDown(input, { key: 'Escape', code: 'Escape', altKey: true })).toBe(false);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(input.value).toBe('"alt+escape"');
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape', shiftKey: true });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(input.value).toBe('"shift+escape"');
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('搜索框聚焦时 Alt+K(mac ⌥⌘K)开启录制', () => {
    const { input, toggle, outer } = setup();
    expect(fireEvent.keyDown(input, { key: 'k', code: 'KeyK', altKey: true })).toBe(false);
    expect(outer).not.toHaveBeenCalled();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(input.value).toBe('');
  });
});

// VSCode keybindingsEditorModel.splitKeybindingWords:先按空格切词、再按 `+` 拆;KeybindingItemMatches 的按键匹配与命令名 / id
// 文本匹配是「或」关系 —— `cmd s` 与 `cmd+s` 同样按快捷键搜索,命令名里本来就有这几个词的照样按文本命中。
describe('KeybindingsTabContent — 空格分隔的快捷键搜索(对齐 VSCode splitKeybindingWords)', () => {
  const tk = (_k: string | undefined, fallback: string): string => fallback;
  const cmds = [
    { id: 'save', title: 'Save', hotkey: 'mod+s', fn: vi.fn() },
    { id: 'saveAs', title: 'Save As', hotkey: 'mod+shift+s', fn: vi.fn() },
    { id: 'explorer', title: 'Show Explorer', hotkey: 'mod+shift+e', fn: vi.fn() },
    { id: 'toggleSidebar', title: 'Toggle Side Bar', hotkey: 'mod+b', fn: vi.fn() },
    { id: 'altClick', title: 'Toggle Alt Click Modifier', fn: vi.fn() },
  ];
  const ids = (list: readonly DisplayCommand[]): string[] => list.map((d) => d.cmd.id);

  it('mac:`cmd s` ≡ `cmd+s`;`cmd shift s` / `cmd shift+s` 只命中 ⇧⌘S;引号 `"cmd s"` 精确', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd s', 'mac'))).toEqual(['save', 'saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd  shift s', 'mac'))).toEqual(['saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd shift+s', 'mac'))).toEqual(['saveAs']);
    expect(ids(selectVisibleKeybindingCommands(mac, '"cmd s"', 'mac'))).toEqual(['save']);
  });

  it('非 mac:`ctrl s` 命中 Ctrl+S 与 Ctrl+Shift+S', () => {
    const other = buildKeybindingDisplayCommands(cmds, tk, {}, 'other');
    expect(ids(selectVisibleKeybindingCommands(other, 'ctrl s', 'other'))).toEqual(['save', 'saveAs']);
  });

  it('首词不是修饰键(`toggle side`)→ 仍按文本;各词都像修饰键 + 主键、命令名里也有(`alt click`)→ 两种都命中', () => {
    const mac = buildKeybindingDisplayCommands(cmds, tk, {}, 'mac');
    expect(ids(selectVisibleKeybindingCommands(mac, 'toggle side', 'mac'))).toEqual(['toggleSidebar']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'alt click', 'mac'))).toEqual(['altClick']);
    expect(ids(selectVisibleKeybindingCommands(mac, 'cmd', 'mac'))).toEqual(['save', 'saveAs', 'explorer', 'toggleSidebar']);
  });
});

// VSCode keybindingsEditor.updateKeybinding:`currentKey !== key` 才写;录到与当前生效键相同的组合 → 不改(不标「已修改」)。
// 录到的组合等于默认键而当前有用户覆盖 → 等同「恢复默认」删覆盖(同设置页「改回默认值即重置」)。
describe('KeybindingsTabContent — 保存与当前 / 默认相同的组合', () => {
  function pressInModal(init: KeyboardEventInit) {
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    });
  }
  function recordAndSave(container: HTMLElement, id: string, init: KeyboardEventInit) {
    fireEvent.click(container.querySelector(`[data-keybinding-edit="${id}"]`)!);
    pressInModal(init);
    pressInModal({ key: 'Enter' });
    expect(document.querySelector('.wm-modal-content')).toBeNull();
  }

  it('录到当前生效键(默认键,无覆盖)→ 不写覆盖', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    recordAndSave(container, 'a', { key: 'a', ctrlKey: true });
    expect(useKeybindingsStore.getState().overrides).toEqual({});
  });

  it('录到当前生效键(已有覆盖)→ 覆盖不变', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    recordAndSave(container, 'a', { key: 'x', ctrlKey: true });
    expect(useKeybindingsStore.getState().overrides).toEqual({ a: 'mod+x' });
  });

  it('有覆盖时录回默认键 → 删除覆盖(= 恢复默认),行上不再有可用的重置按钮', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    recordAndSave(container, 'a', { key: 'a', ctrlKey: true });
    expect(useKeybindingsStore.getState().overrides).toEqual({});
    expect((container.querySelector('button[aria-label*="恢复默认"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('有覆盖时录回默认键、但该键已被另一命令的用户绑定占用 → 写覆盖(恢复默认会落回默认层、被那条用户绑定压过)', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+b', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x', b: 'mod+a' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    // 有冲突时 Enter 不保存,须显式点「保存」
    fireEvent.click(
      Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find((b) => b.textContent === '保存')!,
    );
    expect(useKeybindingsStore.getState().overrides).toEqual({ a: 'mod+a', b: 'mod+a' });
  });

  function clickModalSave() {
    fireEvent.click(
      Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find((b) => b.textContent === '保存')!,
    );
  }

  it('有覆盖时录回默认键、但该键也是先注册的另一命令的默认键 → 写覆盖(恢复默认会落回默认层、同层先注册者胜出);弹窗预测本命令响应', () => {
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain('保存后由本命令响应');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({ a: 'mod+a' });
    expect(selectShadowedBindings(coApp.commands.getAll(), 'other', useKeybindingsStore.getState().overrides).has('a')).toBe(false);
  });

  it('有覆盖时录回默认键、另一命令的同键默认绑定注册在后 → 删覆盖(恢复默认后本命令仍胜出);弹窗按恢复默认给理由(先注册,不是用户设置优先)', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+a', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('保存后恢复默认，由本命令响应此快捷键（本命令先注册），上述命令不再响应它。');
    expect(text).not.toContain('用户设置的快捷键优先于默认');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({});
    expect(selectShadowedBindings(coApp.commands.getAll(), 'other', {}).has('a')).toBe(false);
  });

  it('弹窗预测按保存实际走的分支:录到当前生效键(不写覆盖)而该键由先注册的另一命令响应 → 预测仍由对方响应(先注册的默认绑定),保存后确实不变', () => {
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('「B」先注册且默认也绑定了这个快捷键，保存后仍由「B」响应');
    expect(text).not.toContain('保存后由本命令响应');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({});
    expect(selectShadowedBindings(coApp.commands.getAll(), 'other', {}).get('a')?.id).toBe('b');
  });

  it('录到当前生效键(不写)且本命令本来就响应它 → 弹窗说明本命令已在响应、保存不作更改,不说上述命令「不再」响应', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+a', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('此快捷键已由本命令响应，保存不作更改；上述命令不响应它。');
    expect(text).not.toContain('不再响应');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({});
    expect(selectShadowedBindings(coApp.commands.getAll(), 'other', {}).get('b')?.id).toBe('a');
  });

  it('多默认键命令录主键(不写):胜出方按所录按键判断 —— 附加键被别的命令压过不影响,说明不提那条命令', () => {
    coApp.commands.register({ id: 'x', title: 'Xcmd', hotkey: 'mod+b', fn: vi.fn() });
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', secondaryHotkeys: ['mod+b'], fn: vi.fn() });
    coApp.commands.register({ id: 'y', title: 'Ycmd', hotkey: 'mod+a', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('Ycmd');
    expect(text).not.toContain('Xcmd');
    expect(text).toContain('此快捷键已由本命令响应，保存不作更改；上述命令不响应它。');
  });

  it('冲突命令的条件只与本命令部分重叠(另一命令在 Markdown 编辑器里的用户绑定)→ 录回默认键时说明它在部分上下文中仍响应,不说「不再响应」', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'm', title: 'Mcmd', hotkey: 'mod+m', when: 'markdownEditorFocus', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+j', m: 'mod+k' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'k', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('「Mcmd」与本命令的生效条件只部分重叠，在部分上下文中仍会响应它。');
    expect(text).not.toContain('不再响应');
  });

  it('同键默认绑定条件只部分重叠、录到当前生效键(不写)→ 说明另一命令在部分上下文中仍响应,不说「不响应」', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'm', title: 'Mcmd', hotkey: 'mod+k', when: 'markdownEditorFocus', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'k', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('「Mcmd」与本命令的生效条件只部分重叠，在部分上下文中仍会响应它。');
    expect(text).not.toContain('上述命令不响应它');
  });

  it('本命令有一条等于默认键的多余覆盖时录回默认键(删覆盖)→ 冲突命令原来就不响应,说明不写「不再响应」', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+a', fn: vi.fn() });
    coApp.commands.register({ id: 'b', title: 'B', hotkey: 'mod+a', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { a: 'mod+a' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'a', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('保存后仍由本命令响应此快捷键；上述命令不响应它。');
    expect(text).not.toContain('不再响应');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({});
  });

  // 第 279 轮 B1:冲突列表不论条件列出全部同键命令 → 保存前在响应的无条件用户绑定也在列表里;保存后它在编辑器外仍响应(部分重叠说明)。
  it('冲突列表里的有条件命令保存前不响应、无条件用户绑定在响应 → 两者都列出,不说「仍由本命令响应」,说明无条件命令在部分上下文仍响应', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+j', when: 'editorTextFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'c', title: 'Ccmd', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'u', title: 'Ucmd', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { u: 'mod+k' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'k', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('Ccmd');
    expect(text).toContain('Ucmd');
    expect(text).not.toContain('保存后仍由本命令响应');
    expect(text).toContain('保存后由本命令响应此快捷键，但「Ucmd」与本命令的生效条件只部分重叠');
    clickModalSave();
    expect(useKeybindingsStore.getState().overrides).toEqual({ u: 'mod+k', a: 'mod+k' });
  });

  // 第 280 轮 A1 复审:条件互斥(终端 / 编辑器正文)的冲突命令曾被说成「只部分重叠」;互斥时如实说明各自在自己的上下文响应。
  it('冲突命令的条件与本命令互斥(终端获焦 / 编辑器正文获焦)→ 说明互不重叠、各自响应,不说「只部分重叠」', () => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+j', when: 'terminalFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'e', title: 'Ecmd', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'k', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain('保存后由本命令响应此快捷键；「Ecmd」与本命令的生效条件互不重叠，在各自的上下文中各自响应。');
    expect(text).not.toContain('部分重叠');
    expect(text).not.toContain('不再响应');
  });

  it.each([
    [false, '保存后由本命令响应此快捷键；「Ecmd」和「Fcmd」与本命令的生效条件互不重叠，在各自的上下文中各自响应。'],
    [true, '保存后由本命令响应此快捷键，但「Dcmd」与本命令的生效条件只部分重叠，在部分上下文中仍会响应它。'],
  ] as const)('多个条件与本命令互斥的冲突命令 → 复数句式;另有部分重叠的命令(%s)时只按部分重叠说明后者', (withPartial, expected) => {
    coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+j', when: 'terminalFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'e', title: 'Ecmd', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
    coApp.commands.register({ id: 'f', title: 'Fcmd', hotkey: 'mod+k', when: 'editorFocus', fn: vi.fn() });
    if (withPartial) coApp.commands.register({ id: 'd', title: 'Dcmd', hotkey: 'mod+k', when: 'debugStopped', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
    pressInModal({ key: 'k', ctrlKey: true });
    const text = document.querySelector('.wm-modal-content')!.textContent;
    expect(text).toContain(expected);
    if (withPartial) expect(text).not.toContain('互不重叠');
  });

  // 第 128 轮 A1 复审:曾用 common.list_separator 连接 → en「“Mone”, “Ntwo” only partly share」缺连接词;改按界面语言 Intl.ListFormat conjunction。
  it.each([
    ['en', ['Mone', 'Ntwo'], 'but “Mone” and “Ntwo” only partly share'],
    ['en', ['Mone', 'Ntwo', 'Pthree'], 'but “Mone”, “Ntwo”, and “Pthree” only partly share'],
    ['zh', ['Mone', 'Ntwo'], '但「Mone」和「Ntwo」与本命令的生效条件只部分重叠'],
  ] as const)('多个条件只部分重叠的冲突命令(%s):逐个加引号、按界面语言用连接词连接、用复数句式 %#', (locale, titles, expected) => {
    const prev = getLocale();
    setLocale(locale);
    try {
      coApp.commands.register({ id: 'a', title: 'A', hotkey: 'mod+k', when: 'editorTextFocus', fn: vi.fn() });
      const whens = ['markdownEditorFocus', 'debugStopped', 'debugRunning'] as const;
      const overrides: Record<string, string> = { a: 'mod+j' };
      titles.forEach((title, i) => {
        coApp.commands.register({ id: `c${i}`, title, when: whens[i], fn: vi.fn() });
        overrides[`c${i}`] = 'mod+k';
      });
      useKeybindingsStore.setState({ overrides });
      const { container } = render(<KeybindingsTabContent />);
      fireEvent.click(container.querySelector('[data-keybinding-edit="a"]')!);
      pressInModal({ key: 'k', ctrlKey: true });
      const text = document.querySelector('.wm-modal-content')!.textContent;
      expect(text).toContain(expected);
      if (locale === 'en') expect(text).toContain('still respond to it in some contexts.');
    } finally {
      setLocale(prev);
    }
  });

  it('无默认键的命令:未绑定时 Backspace 保存 → 不写;已加覆盖后 Backspace 保存 → 删覆盖', () => {
    coApp.commands.register({ id: 'plain', title: 'Plain', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    recordAndSave(container, 'plain', { key: 'Backspace' });
    expect(useKeybindingsStore.getState().overrides).toEqual({});
    act(() => useKeybindingsStore.getState().setHotkey('plain', 'mod+k'));
    recordAndSave(container, 'plain', { key: 'Backspace' });
    expect(useKeybindingsStore.getState().overrides).toEqual({});
  });

  it('多默认键命令(主键 + 附加键)有覆盖时录回主键 → 写覆盖(恢复默认会连附加键一起恢复,两者不等价)', () => {
    coApp.commands.register({ id: 'm', title: 'Multi', hotkey: 'mod+a', secondaryHotkeys: ['mod+y'], fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { m: 'mod+x' } });
    const { container } = render(<KeybindingsTabContent />);
    recordAndSave(container, 'm', { key: 'a', ctrlKey: true });
    expect(useKeybindingsStore.getState().overrides).toEqual({ m: 'mod+a' });
  });

  it('右键「删除快捷键」对无默认键、已加覆盖的命令 → 删覆盖(不留「已修改」的空覆盖)', async () => {
    coApp.commands.register({ id: 'plain', title: 'Plain', fn: vi.fn() });
    useKeybindingsStore.setState({ overrides: { plain: 'mod+k' } });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.contextMenu(container.querySelector('[data-keybinding-row="plain"]')!);
    const remove = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find((el) =>
      el.textContent?.includes('删除快捷键'),
    )!;
    fireEvent.click(remove);
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(useKeybindingsStore.getState().overrides).toEqual({});
  });
});

// 录键弹窗点冲突项 = 「显示相同的快捷键」(VSCode showSimilarKeybindings):与右键菜单同样写引号精确查询,不混入多修饰键的绑定。
describe('KeybindingsTabContent — 录键弹窗点冲突项按精确键位过滤', () => {
  it('录到 Ctrl+S 点冲突项「Save」→ 查询 `"ctrl+s"`,只列 Ctrl+S,不连带 Ctrl+Shift+S', () => {
    coApp.commands.register({ id: 'save', title: 'Save', hotkey: 'mod+s', fn: vi.fn() });
    coApp.commands.register({ id: 'saveAs', title: 'Save As', hotkey: 'mod+shift+s', fn: vi.fn() });
    coApp.commands.register({ id: 'other', title: 'Other', fn: vi.fn() });
    const { container } = render(<KeybindingsTabContent />);
    fireEvent.click(container.querySelector('[data-keybinding-edit="other"]')!);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-keybinding-conflicts] button')!);
    expect((container.querySelector('input') as HTMLInputElement).value).toBe('"ctrl+s"');
    const rows = Array.from(container.querySelectorAll('[data-keybinding-row]')).map((li) => li.getAttribute('data-keybinding-row'));
    expect(rows).toEqual(['save']);
  });
});
