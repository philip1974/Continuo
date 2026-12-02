// @vitest-environment jsdom
// BDD: os-file-drop「右键菜单开着时从 Finder 拖入」(第 139 轮 A2)—— Radix 右键菜单(模态)开着时 body 内联 pointer-events:none,
// 拖放命中只剩 <html>:树 / 编辑器 / 终端的拖放处理都收不到,落到窗口级 drop(文件在编辑器打开、文件夹换掉工作区)。
// 外部拖入进入窗口(dragenter)即关闭菜单(同按 Esc),body 指针事件恢复,之后的 dragover / drop 落到实际元素。
// VSCode macOS 右键菜单是原生模态菜单,开始外部拖入之前菜单已关闭。见同目录 README。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabContextMenu } from '../../lib/TabContextMenu';
import { TerminalContextMenu } from '../../panels/Terminal/TerminalContextMenu';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => cleanup());

const dragEnterWindow = () =>
  act(() => {
    document.documentElement.dispatchEvent(new Event('dragenter', { bubbles: true, cancelable: true }));
  });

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
    const noop = () => {};
    render(
      <TerminalContextMenu
        actions={{ hasSelection: () => false, copy: noop, paste: noop, selectAll: noop, clearSelection: noop, clear: noop, focus }}
        onSplit={async () => null}
      >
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

  it('菜单关闭后不再监听:之后的 dragenter 不派发 Esc', async () => {
    const onKeyDown = vi.fn();
    render(
      <TabContextMenu entries={() => [{ label: 'Close', onSelect: () => {} }]}>
        <div data-testid="trigger">tab</div>
      </TabContextMenu>,
    );
    fireEvent.contextMenu(screen.getByTestId('trigger'));
    await dragEnterWindow();
    document.addEventListener('keydown', onKeyDown, true);
    try {
      await dragEnterWindow();
      expect(onKeyDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', onKeyDown, true);
    }
  });

  it('源码守护:src 下每个 ContextMenu.Content 都挂 dismissMenuOnDragEnter(资源管理器 / 终端 / tab 与列表行菜单)', () => {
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
      const contents = readFileSync(f, 'utf8').match(/<Menu\.Content\b[^>]*?>/gs) ?? [];
      expect(contents.length, f).toBeGreaterThan(0);
      for (const c of contents) expect(c, f).toContain('ref={dismissMenuOnDragEnter}');
    }
  });
});
