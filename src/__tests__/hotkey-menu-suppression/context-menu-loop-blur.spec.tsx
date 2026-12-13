// @vitest-environment jsdom
// BDD: hotkey-menu-suppression「右键菜单 ↑↓ 到头回绕、窗口失焦即关」(第 190 轮 B 组)。
// VSCode 上下文菜单(base/browser/ui/menu/menu.ts)↑↓ 到头回绕;contextMenuHandler.ts 在菜单所在窗口 BLUR 时隐藏菜单。
// 三种 Radix 右键菜单(资源管理器 / 终端 / tab 与列表行)同此;自研 DropdownMenu 早已回绕、失焦即关。见同目录 README。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabContextMenu } from '../../lib/TabContextMenu';
import { ContextMenu as ExplorerContextMenu, type ContextMenuActions } from '../../panels/Explorer/ContextMenu';
import { TerminalContextMenu } from '../../panels/Terminal/TerminalContextMenu';
import type { FileEntry } from '../../lib/fs/types';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const noop = () => {};
const explorerActions = (): ContextMenuActions => ({
  onRename: noop,
  onNewFile: noop,
  onNewDir: noop,
  onCopyPath: noop,
  onCopyRelativePath: noop,
  onRevealInFinder: noop,
  onOpenInTerminal: noop,
  onTrash: noop,
  onCut: noop,
  onCopy: noop,
  onPaste: noop,
});

/** 三种右键菜单,触发区都是 data-testid="trigger"。 */
const MENUS: ReadonlyArray<readonly [string, () => ReactElement]> = [
  [
    'TabContextMenu(tab / 列表行)',
    () => (
      <TabContextMenu
        entries={() => [
          { label: 'Close', onSelect: noop },
          { label: 'Close Others', onSelect: noop },
          'separator',
          { label: 'Close All', onSelect: noop },
        ]}
      >
        <div data-testid="trigger">tab</div>
      </TabContextMenu>
    ),
  ],
  [
    'TerminalContextMenu',
    () => (
      <TerminalContextMenu
        actions={{ hasSelection: () => true, copy: noop, paste: noop, selectAll: noop, clearSelection: noop, clear: noop, focus: noop }}
        onSplit={async () => null}
      >
        <div data-testid="trigger">term</div>
      </TerminalContextMenu>
    ),
  ],
  [
    '资源管理器 ContextMenu',
    () => (
      <ExplorerContextMenu
        target={{ path: '/work/a.ts', name: 'a.ts', isDirectory: false } as FileEntry}
        selectedPaths={new Set(['/work/a.ts'])}
        rootPath="/work"
        actions={explorerActions()}
        hasClipboard={false}
        pluginItems={[]}
      >
        <div data-testid="trigger">row</div>
      </ExplorerContextMenu>
    ),
  ],
];

const nextTask = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

const enabledItems = (): HTMLElement[] =>
  screen.getAllByRole('menuitem').filter((el) => !el.hasAttribute('data-disabled'));

describe('右键菜单键盘回绕(VSCode 菜单 ↑↓ 到头回绕)', () => {
  for (const [name, ui] of MENUS) {
    it(`${name}:末项按 ↓ 回到首项,首项按 ↑ 回到末项`, async () => {
      render(ui());
      fireEvent.contextMenu(screen.getByTestId('trigger'));
      const items = enabledItems();
      expect(items.length).toBeGreaterThan(1);
      const first = items[0]!;
      const last = items.at(-1)!;
      act(() => last.focus());
      fireEvent.keyDown(last, { key: 'ArrowDown' });
      await nextTask(); // Radix RovingFocusGroup 在 setTimeout 里移焦点
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: 'ArrowUp' });
      await nextTask();
      expect(document.activeElement).toBe(last);
    });
  }
});

describe('右键菜单所在窗口失焦即关(VSCode contextMenuHandler:targetWindow BLUR → hideContextView)', () => {
  for (const [name, ui] of MENUS) {
    it(`${name}:window blur → 菜单关闭,body 指针事件还原、触发区 data-state 回到 closed;之后再右键照常打开`, () => {
      render(ui());
      const trigger = screen.getByTestId('trigger');
      fireEvent.contextMenu(trigger);
      expect(screen.getByRole('menu')).toBeTruthy();
      act(() => {
        window.dispatchEvent(new FocusEvent('blur'));
      });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.body.style.pointerEvents).toBe('');
      expect(trigger.getAttribute('data-state')).toBe('closed');

      fireEvent.contextMenu(trigger);
      expect(screen.getByRole('menu')).toBeTruthy();
    });

    it(`${name}:菜单内元素失焦(不冒泡到 window)不关闭菜单`, () => {
      render(ui());
      fireEvent.contextMenu(screen.getByTestId('trigger'));
      const [a, b] = enabledItems();
      act(() => a!.focus());
      act(() => b!.focus());
      // 捕获阶段的 window 监听也只认 window 自身失焦
      act(() => {
        a!.dispatchEvent(new FocusEvent('blur'));
      });
      expect(screen.getByRole('menu')).toBeTruthy();
    });
  }

  it('菜单关闭即移除 window 上的 blur 监听', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    render(MENUS[0]![1]());
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    const registered = add.mock.calls.filter(([type]) => type === 'blur');
    expect(registered.length).toBeGreaterThan(0);
    const listener = registered.at(-1)![1];
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(remove.mock.calls.some(([type, fn]) => type === 'blur' && fn === listener)).toBe(true);
  });
});

describe('源码守护', () => {
  it('src 下每个 Radix ContextMenu.Content / SubContent 都带 loop 并挂共用关闭 ref', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (name === '__tests__' || name === 'node_modules') continue;
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name)) files.push(full);
      }
    };
    walk(SRC_ROOT);
    const users = files.filter((f) => readFileSync(f, 'utf8').includes('@radix-ui/react-context-menu'));
    expect(users.length).toBeGreaterThanOrEqual(3);
    for (const f of users) {
      const src = readFileSync(f, 'utf8');
      const contents = src.match(/<Menu\.(?:Sub)?Content\b[^>]*?>/gs) ?? [];
      expect(contents.length, f).toBeGreaterThan(0);
      for (const c of contents) {
        expect(c, f).toMatch(/\bloop\b/);
        expect(c, f).toContain('ref={dismissContextMenu}');
      }
    }
  });
});
