// @vitest-environment jsdom
// 资源管理器右键菜单的菜单项与 design MenuItem 同一实现(与 DropdownMenu 一致):Radix ContextMenu.Item asChild 包
// design MenuItem,键盘漫游 / 选中 / 焦点还原仍由 Radix 负责;浮层阴影用 shadow-popover。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { ContextMenu, type ContextMenuActions } from '../../panels/Explorer/ContextMenu';
import type { FileEntry } from '../../lib/fs/types';
import { osVariantKey, setLocale, t } from '../../i18n';

function makeActions(): ContextMenuActions {
  return {
    onRename: vi.fn(),
    onNewFile: vi.fn(),
    onNewDir: vi.fn(),
    onCopyPath: vi.fn(),
    onCopyRelativePath: vi.fn(),
    onRevealInFinder: vi.fn(),
    onOpenInTerminal: vi.fn(),
    onTrash: vi.fn(),
    onCut: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
  };
}

const file = { path: '/work/a.ts', name: 'a.ts', isDirectory: false } as FileEntry;

function openMenu(actions: ContextMenuActions) {
  const r = render(
    <ContextMenu
      target={file}
      selectedPaths={new Set(['/work/a.ts'])}
      rootPath="/work"
      actions={actions}
      hasClipboard={false}
      pluginItems={[{ id: 'p1', label: 'Plugin Item', fn: vi.fn() }]}
    >
      <div data-testid="trigger">row</div>
    </ContextMenu>,
  );
  fireEvent.contextMenu(r.getByTestId('trigger'));
  return r;
}

const items = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'));

afterEach(() => cleanup());

describe('Explorer 右键菜单 — design MenuItem + shadow-popover', () => {
  it('所有菜单项(含插件项)都是 design MenuItem(.wm-menu-item),菜单容器用 shadow-popover', () => {
    openMenu(makeActions());
    const all = items();
    expect(all.length).toBeGreaterThan(5);
    for (const el of all) expect(el.classList.contains('wm-menu-item')).toBe(true);
    const content = document.querySelector('[role=menu]')!;
    expect(content.className).toContain('shadow-popover');
    expect(content.className).not.toMatch(/\bshadow-xl\b/);
  });

  it('重命名项快捷键 F2 走 shortcut 槽;移到废纸篓是 danger 变体', () => {
    openMenu(makeActions());
    const rename = items().find((el) => el.querySelector('.wm-menu-item__shortcut')?.textContent === 'F2');
    expect(rename).toBeDefined();
    const trash = items().filter((el) => el.dataset.variant === 'danger');
    expect(trash).toHaveLength(1);
  });

  it('点击菜单项 → 触发对应 action 并关闭菜单', () => {
    const actions = makeActions();
    openMenu(actions);
    const cut = items().find((el) => el.textContent?.includes('Cut') || el.textContent?.includes('剪切'))!;
    fireEvent.click(cut);
    expect(actions.onCut).toHaveBeenCalledWith(['/work/a.ts']);
    expect(document.querySelector('[role=menu]')).toBeNull();
  });

  it('键盘:菜单项可经 Radix 高亮(data-highlighted)并由 Enter 选中', () => {
    const actions = makeActions();
    openMenu(actions);
    const cut = items().find((el) => el.textContent?.includes('Cut') || el.textContent?.includes('剪切'))!;
    act(() => {
      fireEvent.pointerMove(cut, { pointerType: 'mouse' });
      cut.focus();
    });
    expect(document.activeElement).toBe(cut);
    expect(cut.hasAttribute('data-highlighted')).toBe(true);
    fireEvent.keyDown(cut, { key: 'Enter' });
    expect(actions.onCut).toHaveBeenCalledTimes(1);
  });

  // 「移到废纸篓」可能打开删除确认框(自聚焦):Radix 关闭后的焦点还原(setTimeout)若照常执行,会把焦点抢回遮罩后的
  // 触发行。故该项跳过还原,焦点由 onTrash 的实现方负责;普通项(剪切等)仍还原到触发行。
  it('选「移到废纸篓」→ 跳过 Radix 焦点还原(不把焦点还给触发行);选「剪切」→ 照常还原', async () => {
    const actions = makeActions();
    const r = render(
      <ContextMenu
        target={file}
        selectedPaths={new Set(['/work/a.ts'])}
        rootPath="/work"
        actions={actions}
        hasClipboard={false}
        pluginItems={[]}
      >
        <div data-testid="trigger" tabIndex={0}>
          row
        </div>
      </ContextMenu>,
    );
    const trigger = r.getByTestId('trigger');
    // 右键前焦点在该行(Radix 关闭时还原到打开前的焦点)
    trigger.focus();
    fireEvent.contextMenu(trigger);
    const trash = items().find((el) => el.dataset.variant === 'danger')!;
    fireEvent.click(trash);
    expect(actions.onTrash).toHaveBeenCalledWith(['/work/a.ts']);
    await new Promise((res) => setTimeout(res, 20));
    expect(document.activeElement).not.toBe(trigger);

    trigger.focus();
    fireEvent.contextMenu(trigger);
    const cut = items().find((el) => el.textContent?.includes('Cut') || el.textContent?.includes('剪切'))!;
    fireEvent.click(cut);
    await new Promise((res) => setTimeout(res, 20));
    expect(document.activeElement).toBe(trigger);
  });
});

// 第 190 轮 B 组:分组与顺序照 VSCode fileActions.contribution.ts(MenuId.ExplorerContext)——
// navigation(新建文件…、新建文件夹…、在侧边打开、在 Finder 中显示、在集成终端中打开)─ 4_search ─ 5_cutcopypaste(剪切、复制、粘贴)
// ─ 6_copypath ─ 7_modification(重命名…、移到废纸篓);「粘贴」when ExplorerFolderContext(文件夹 / 空白处常显),
// precondition FileCopiedContext(无剪贴板置灰)。
describe('Explorer 右键菜单 — VSCode 分组与顺序', () => {
  beforeEach(() => setLocale('en'));

  const SEP = '─';
  /** 菜单的项(名称,不含键位 / 计数)与分隔线,按 DOM 顺序。 */
  const structure = (): string[] =>
    Array.from(document.querySelector('[role=menu]')!.querySelectorAll<HTMLElement>('[role=menuitem], [role=separator]')).map(
      (el) => (el.getAttribute('role') === 'separator' ? SEP : (el.querySelector('.wm-menu-item__content')?.textContent ?? '')),
    );
  const menuItem = (label: string): HTMLElement =>
    items().find((el) => el.querySelector('.wm-menu-item__content')?.textContent === label)!;

  function open(target: FileEntry | null, opts: { hasClipboard?: boolean; selected?: string[]; actions?: ContextMenuActions } = {}) {
    const actions = opts.actions ?? { ...makeActions(), onOpenToSide: vi.fn(), onFindInFolder: vi.fn() };
    const r = render(
      <ContextMenu
        target={target}
        selectedPaths={new Set(opts.selected ?? (target ? [target.path] : []))}
        rootPath="/work"
        actions={actions}
        hasClipboard={opts.hasClipboard ?? false}
        pluginItems={[]}
      >
        <div data-testid="trigger">row</div>
      </ContextMenu>,
    );
    fireEvent.contextMenu(r.getByTestId('trigger'));
    return actions;
  }

  const folder = { path: '/work/src', name: 'src', isDirectory: true } as FileEntry;
  const L = {
    newFile: () => t('panels.explorer.ctx.new_file'),
    newFolder: () => t('panels.explorer.ctx.new_folder'),
    openToSide: () => t('panels.explorer.ctx.open_to_side'),
    reveal: () => t(osVariantKey('panels.explorer.ctx.reveal_in_finder')),
    terminal: () => t('panels.explorer.ctx.open_in_terminal'),
    find: () => t('panels.explorer.ctx.find_in_folder'),
    cut: () => t('panels.explorer.ctx.cut'),
    copy: () => t('panels.explorer.ctx.copy'),
    paste: () => t('panels.explorer.ctx.paste'),
    copyPath: () => t('panels.explorer.ctx.copy_path'),
    copyRel: () => t('panels.explorer.ctx.copy_relative_path'),
    rename: () => t('panels.explorer.ctx.rename'),
    trash: () => t(osVariantKey('panels.explorer.ctx.trash')),
  };

  it('文件夹:新建文件… 新建文件夹… 在 Finder 中显示 在集成终端中打开 ─ 在文件夹中查找… ─ 剪切 复制 粘贴 ─ 复制路径 复制相对路径 ─ 重命名… 移到废纸篓', () => {
    open(folder, { hasClipboard: true });
    expect(structure()).toEqual([
      L.newFile(), L.newFolder(), L.reveal(), L.terminal(), SEP,
      L.find(), SEP,
      L.cut(), L.copy(), L.paste(), SEP,
      L.copyPath(), L.copyRel(), SEP,
      L.rename(), L.trash(),
    ]);
  });

  it('文件:在侧边打开 在 Finder 中显示 ─ 剪切 复制 ─ 复制路径 复制相对路径 ─ 重命名… 移到废纸篓(无粘贴)', () => {
    open(file, { hasClipboard: true });
    expect(structure()).toEqual([
      L.openToSide(), L.reveal(), SEP,
      L.cut(), L.copy(), SEP,
      L.copyPath(), L.copyRel(), SEP,
      L.rename(), L.trash(),
    ]);
  });

  it('空白处:新建文件… 新建文件夹… ─ 在文件夹中查找… ─ 粘贴', () => {
    open(null, { hasClipboard: true });
    expect(structure()).toEqual([L.newFile(), L.newFolder(), SEP, L.find(), SEP, L.paste()]);
  });

  it('「粘贴」无剪贴板时仍显示、置灰(aria-disabled,选不中);有剪贴板时可用', () => {
    const actions = open(folder, { hasClipboard: false });
    const paste = menuItem(L.paste());
    expect(paste).toBeDefined();
    expect(paste.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(paste);
    expect(actions.onPaste).not.toHaveBeenCalled();
    cleanup();

    const actions2 = open(null, { hasClipboard: false });
    expect(menuItem(L.paste()).getAttribute('aria-disabled')).toBe('true');
    cleanup();

    const actions3 = open(folder, { hasClipboard: true });
    expect(menuItem(L.paste()).hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(menuItem(L.paste()));
    expect(actions3.onPaste).toHaveBeenCalledWith('/work/src');
    expect(actions2.onPaste).not.toHaveBeenCalled();
  });

  it('「新建文件… / 新建文件夹… / 重命名…」带省略号(与命令标题一致,VSCode NEW_FILE_LABEL / TRIGGER_RENAME_LABEL)', () => {
    for (const locale of ['en', 'zh', 'ko'] as const) {
      setLocale(locale);
      expect(t('panels.explorer.ctx.new_file')).toBe(t('commands.explorer.new_file.title'));
      expect(t('panels.explorer.ctx.new_folder')).toBe(t('commands.explorer.new_folder.title'));
      expect(t('panels.explorer.ctx.rename')).toMatch(/…$/);
    }
  });

  // VSCode revealFileInOS / openInIntegratedTerminal 用 getMultiSelectedResources:右键项在多选集中时作用于全部选中项。
  it('多选:「在 Finder 中显示」「在集成终端中打开」作用于全部选中项', () => {
    const selected = ['/work/a.ts', '/work/src', '/work/lib'];
    const actions = open(folder, { selected });
    fireEvent.click(menuItem(L.reveal()));
    expect(actions.onRevealInFinder).toHaveBeenCalledWith(selected);
    cleanup();

    const actions2 = open(folder, { selected });
    fireEvent.click(menuItem(L.terminal()));
    expect(actions2.onOpenInTerminal).toHaveBeenCalledWith(selected);
  });

  it('右键项不在多选集中:只作用于右键项', () => {
    const actions = open(folder, { selected: ['/work/a.ts', '/work/lib'] });
    fireEvent.click(menuItem(L.reveal()));
    expect(actions.onRevealInFinder).toHaveBeenCalledWith(['/work/src']);
  });
});
