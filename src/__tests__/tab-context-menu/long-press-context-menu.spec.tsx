// @vitest-environment jsdom
// BDD:触摸 / 笔长按打开右键菜单 = 在按下处右键(VSCode Gesture Contextmenu 带 initialTarget,走与右键同一处理)。
// Radix ContextMenuTrigger 的长按计时器(700ms)直接打开菜单、不派发 contextmenu:嵌套触发区(资源管理器空白处菜单包住
// 行菜单)各开一个;触发区 / 行上 onContextMenu 里的目标登记(多选作用集、搜索活动行、tab 焦点还原 / popout 宿主)被跳过。
// 见同目录 README「触摸 / 笔长按」。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setLocale } from '@/i18n';
import { ContextMenu, type ContextMenuActions } from '@/panels/Explorer/ContextMenu';
import { TabContextMenu } from '@/lib/TabContextMenu';

const menus = () => screen.queryAllByRole('menu');
const hasItem = (name: RegExp) => screen.queryAllByRole('menuitem').some((el) => name.test(el.textContent ?? ''));

async function longPress(el: HTMLElement, pointerType: 'touch' | 'pen' = 'touch') {
  fireEvent.pointerDown(el, { pointerType, clientX: 10, clientY: 20 });
  await act(async () => {
    vi.advanceTimersByTime(900);
  });
}

beforeEach(() => {
  setLocale('en');
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('资源管理器:空白处菜单包住行菜单', () => {
  function renderNested(onRowContextMenu = vi.fn()) {
    const props = {
      selectedPaths: new Set<string>(),
      rootPath: '/w',
      actions: {} as ContextMenuActions,
      hasClipboard: false,
      pluginItems: [],
    };
    render(
      <ContextMenu target={null} {...props}>
        <div data-testid="blank">
          <ContextMenu target={{ path: '/w/a.ts', name: 'a.ts', isDirectory: false } as never} {...props}>
            <div role="treeitem" tabIndex={0} aria-selected="false" onContextMenu={onRowContextMenu}>
              a.ts
            </div>
          </ContextMenu>
        </div>
      </ContextMenu>,
    );
    return { row: screen.getByRole('treeitem'), onRowContextMenu };
  }

  it.each(['touch', 'pen'] as const)('%s 长按行 → 只出一个菜单,且是行菜单(有「重命名」、无「新建文件」)', async (pointerType) => {
    const { row } = renderNested();
    await longPress(row, pointerType);
    expect(menus()).toHaveLength(1);
    expect(hasItem(/^Rename/)).toBe(true);
    expect(hasItem(/^New File/)).toBe(false);
  });

  it('长按行 → 行上的 onContextMenu(目标登记)照常执行,目标为按下的行', async () => {
    const { row, onRowContextMenu } = renderNested();
    await longPress(row);
    expect(onRowContextMenu).toHaveBeenCalledTimes(1);
    expect(onRowContextMenu.mock.calls[0]![0].target).toBe(row);
  });

  it('Esc 一次 → 不留菜单', async () => {
    const { row } = renderNested();
    await longPress(row);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(menus()).toHaveLength(0);
  });

  it('长按打开后系统再派发 contextmenu(Windows 抬手)→ 仍只一个行菜单', async () => {
    const { row } = renderNested();
    await longPress(row);
    fireEvent.contextMenu(row);
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(menus()).toHaveLength(1);
    expect(hasItem(/^Rename/)).toBe(true);
  });

  it('长按空白处 → 空白处菜单', async () => {
    renderNested();
    await longPress(screen.getByTestId('blank'));
    expect(menus()).toHaveLength(1);
    expect(hasItem(/^New File/)).toBe(true);
  });

  it('鼠标右键行不变:只出行菜单;鼠标按下不启动长按', async () => {
    const { row, onRowContextMenu } = renderNested();
    fireEvent.pointerDown(row, { pointerType: 'mouse' });
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(menus()).toHaveLength(0);
    fireEvent.contextMenu(row);
    expect(menus()).toHaveLength(1);
    expect(hasItem(/^Rename/)).toBe(true);
    expect(onRowContextMenu).toHaveBeenCalledTimes(1);
  });

  it('长按中途移动(滚动)→ 不打开', async () => {
    const { row } = renderNested();
    fireEvent.pointerDown(row, { pointerType: 'touch' });
    fireEvent.pointerMove(row, { pointerType: 'touch' });
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(menus()).toHaveLength(0);
  });
});

describe('tab 右键菜单', () => {
  it('长按 tab → 菜单打开;Esc → 焦点回到 tab(打开前焦点照右键登记)', async () => {
    render(
      <TabContextMenu entries={() => [{ label: 'Close', onSelect: () => {} }]}>
        <div role="tab" tabIndex={0}>
          a.ts
        </div>
      </TabContextMenu>,
    );
    const tab = screen.getByRole('tab');
    tab.focus();
    await longPress(tab);
    expect(menus()).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await act(async () => {
      vi.advanceTimersByTime(10);
    });
    expect(document.activeElement).toBe(tab);
  });
});
