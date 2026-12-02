// @vitest-environment jsdom
// BDD: os-file-drop「右键菜单开着时从 Finder 拖入」(第 139 轮 A2)—— Radix 右键菜单(模态)开着时 body 内联 pointer-events:none,
// 拖放命中只剩 <html>:树 / 编辑器 / 终端的拖放处理都收不到,落到窗口级 drop(文件在编辑器打开、文件夹换掉工作区)。
// 外部拖入进入窗口(dragenter)即关闭菜单(焦点还原同按 Esc),body 指针事件恢复,之后的 dragover / drop 落到实际元素。
// 第 140 轮:直接卸载菜单内容关闭,不派发合成 Esc —— 合成 keydown 经 portal 冒泡到 React 祖先(资源管理器树容器 onKeyDown
// 关掉查找条、onKeyDownCapture 记一次用户按键),window 捕获阶段的录屏浮层也会显示一次 Escape。
// VSCode macOS 右键菜单是原生模态菜单,开始外部拖入之前菜单已关闭。见同目录 README。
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

const dragEnterWindow = () =>
  act(() => {
    document.documentElement.dispatchEvent(new Event('dragenter', { bubbles: true, cancelable: true }));
  });

const noop = () => {};
const terminalActions = (focus: () => void = noop) => ({
  hasSelection: () => false,
  copy: noop,
  paste: noop,
  selectAll: noop,
  clearSelection: noop,
  clear: noop,
  focus,
});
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
      <TabContextMenu entries={() => [{ label: 'Close', onSelect: noop }]}>
        <div data-testid="trigger">tab</div>
      </TabContextMenu>
    ),
  ],
  [
    'TerminalContextMenu',
    () => (
      <TerminalContextMenu actions={terminalActions()} onSplit={async () => null}>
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

describe('右键菜单开着时外部拖入进入窗口 → 关闭菜单、恢复 body 指针事件', () => {
  it('TabContextMenu(tab / 列表行):dragenter → 菜单关闭,body pointer-events 还原', async () => {
    render(
      <TabContextMenu entries={() => [{ label: 'Close', onSelect: () => {} }]}>
        <div data-testid="trigger">tab</div>
      </TabContextMenu>,
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(document.body.style.pointerEvents).toBe('none');

    await dragEnterWindow();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.body.style.pointerEvents).toBe('');
  });

  it('TerminalContextMenu:dragenter → 菜单关闭,焦点照常还给终端', async () => {
    const focus = vi.fn();
    render(
      <TerminalContextMenu actions={terminalActions(focus)} onSplit={async () => null}>
        <div data-testid="term">term</div>
      </TerminalContextMenu>,
    );
    fireEvent.contextMenu(screen.getByTestId('term'));
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(document.body.style.pointerEvents).toBe('none');

    await dragEnterWindow();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.body.style.pointerEvents).toBe('');
    expect(focus).toHaveBeenCalled();
  });

  for (const [name, ui] of MENUS) {
    it(`${name}:关闭不派发任何键盘事件(React 祖先的 onKeyDown / onKeyDownCapture、window 捕获阶段都收不到)`, async () => {
      const reactKeyDown = vi.fn();
      const reactKeyDownCapture = vi.fn();
      const windowKeyDown = vi.fn();
      render(
        <div onKeyDown={reactKeyDown} onKeyDownCapture={reactKeyDownCapture}>
          {ui()}
        </div>,
      );
      fireEvent.contextMenu(screen.getByTestId('trigger'));
      expect(screen.getByRole('menu')).toBeTruthy();
      window.addEventListener('keydown', windowKeyDown, true);
      try {
        await dragEnterWindow();
      } finally {
        window.removeEventListener('keydown', windowKeyDown, true);
      }
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.body.style.pointerEvents).toBe('');
      expect(reactKeyDown).not.toHaveBeenCalled();
      expect(reactKeyDownCapture).not.toHaveBeenCalled();
      expect(windowKeyDown).not.toHaveBeenCalled();
    });

    it(`${name}:拖入关闭后触发区 data-state 回到 closed,再右键照常打开、Esc 照常关闭`, async () => {
      render(ui());
      const trigger = screen.getByTestId('trigger');
      fireEvent.contextMenu(trigger);
      expect(trigger.getAttribute('data-state')).toBe('open');
      await dragEnterWindow();
      expect(screen.queryByRole('menu')).toBeNull();
      expect(trigger.getAttribute('data-state')).toBe('closed');

      fireEvent.contextMenu(trigger);
      expect(screen.getByRole('menu')).toBeTruthy();
      expect(trigger.getAttribute('data-state')).toBe('open');
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(trigger.getAttribute('data-state')).toBe('closed');
    });
  }

  it('菜单(按 Esc)关闭即移除 document 上的 dragenter 监听', async () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    render(
      <TabContextMenu entries={() => [{ label: 'Close', onSelect: () => {} }]}>
        <div data-testid="trigger">tab</div>
      </TabContextMenu>,
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    // 只看本功能的监听(捕获 + once);Radix 合成 ref 随渲染重挂时先清理再重新登记,取最后一次
    const registered = add.mock.calls.filter(
      ([type, , opts]) => type === 'dragenter' && typeof opts === 'object' && opts.capture === true && opts.once === true,
    );
    expect(registered.length).toBeGreaterThan(0);
    const listener = registered.at(-1)![1];
    expect(remove.mock.calls.some(([type, fn]) => type === 'dragenter' && fn === listener)).toBe(false);

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    expect(
      remove.mock.calls.some(
        ([type, fn, opts]) => type === 'dragenter' && fn === listener && typeof opts === 'object' && opts.capture === true,
      ),
    ).toBe(true);
  });

  it('源码守护:src 下每个 ContextMenu.Content 都挂拖入关闭的 ref(资源管理器 / 终端 / tab 与列表行菜单)', () => {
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
      expect(src, f).toContain('useDismissMenuOnDragEnter(');
      const contents = src.match(/<Menu\.Content\b[^>]*?>/gs) ?? [];
      expect(contents.length, f).toBeGreaterThan(0);
      for (const c of contents) expect(c, f).toContain('ref={dismissOnDragEnter}');
    }
  });
});
