// @vitest-environment jsdom
// 第 199 轮 A1 复审:树的右键菜单开着、以及关闭后到焦点还原之间,所在树保持活动(tree-active),选中行不变非活动色。
// - 资源管理器空白处根菜单挂在树外层滚动容器上(祖先),也算树的菜单;
// - Radix FocusScope 卸载后 setTimeout 才还原焦点,中间焦点不在树内 → 触发区 data-menu-open 延续到焦点还原;
// - 菜单动作把焦点移到树外 → 还原后不残留活动。
// 用 tailwind.css 里 tree-active 变体与 high-contrast.css 非活动规则的真实选择器在 DOM 上匹配。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setLocale } from '@/i18n';
import { ContextMenu, type ContextMenuActions } from '@/panels/Explorer/ContextMenu';
import { TabContextMenu } from '@/lib/TabContextMenu';

const read = (rel: string): string => readFileSync(path.resolve(__dirname, '../..', rel), 'utf8');
/** tree-active 变体的条件(`&` 之前的部分):匹配树容器 = 活动树。 */
const ACTIVE_TREE = /@custom-variant tree-active \((.*) &\);/.exec(read('styles/tailwind.css'))![1]!;
/** HC 非活动树选中行规则的树容器部分。 */
const HC_INACTIVE_TREE = /(\[data-selection-tree\]:not\(.*\)) \[aria-selected="true"\] \{\s*outline-style: dotted;/.exec(
  read('styles/high-contrast.css'),
)![1]!;

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const tree = () => document.querySelector<HTMLElement>('[data-selection-tree]')!;
const expectActive = (active: boolean) => {
  expect(tree().matches(ACTIVE_TREE)).toBe(active);
  expect(tree().matches(HC_INACTIVE_TREE)).toBe(!active);
};
const pressEscape = () => fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

beforeEach(() => setLocale('en'));
afterEach(cleanup);

describe('资源管理器空白处根菜单(触发区是树外层滚动容器)', () => {
  function renderExplorer() {
    render(
      <ContextMenu
        target={null}
        selectedPaths={new Set(['/w/a.ts'])}
        rootPath="/w"
        actions={{} as ContextMenuActions}
        hasClipboard={false}
        pluginItems={[]}
      >
        <div data-testid="scroll">
          <div data-selection-tree="" role="tree">
            <div role="treeitem" tabIndex={0} aria-selected="true">
              a.ts
            </div>
          </div>
        </div>
      </ContextMenu>,
    );
    const row = screen.getByRole('treeitem');
    row.focus();
    return row;
  }

  it('菜单开着(焦点在菜单里)树仍是活动的', () => {
    renderExplorer();
    expectActive(true);
    fireEvent.contextMenu(screen.getByTestId('scroll'));
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(tree().contains(document.activeElement)).toBe(false);
    expectActive(true);
  });

  it('Esc 关闭后、焦点还原前(Radix setTimeout)树仍是活动的;还原到行后撤掉 data-menu-open', async () => {
    const row = renderExplorer();
    fireEvent.contextMenu(screen.getByTestId('scroll'));
    pressEscape();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(tree().contains(document.activeElement)).toBe(false);
    expectActive(true);
    await settle();
    expect(document.activeElement).toBe(row);
    expect(screen.getByTestId('scroll').hasAttribute('data-menu-open')).toBe(false);
    expectActive(true);
  });

  it('焦点还原后若焦点不在树内 → 非活动(不残留)', async () => {
    renderExplorer();
    fireEvent.contextMenu(screen.getByTestId('scroll'));
    pressEscape();
    await settle();
    act(() => (document.activeElement as HTMLElement).blur());
    expectActive(false);
  });
});

describe('搜索结果树(TabContextMenu 触发区是树容器自身)', () => {
  function renderSearch(onSelect: () => void = () => {}) {
    render(
      <>
        <TabContextMenu entries={() => [{ label: 'Act', onSelect }]}>
          <div data-selection-tree="" role="tree" tabIndex={0}>
            <div role="treeitem" aria-selected="true">
              a.ts
            </div>
          </div>
        </TabContextMenu>
        <input data-testid="outside" />
      </>,
    );
    tree().focus();
  }

  it('Esc 关闭后、焦点还原前树仍是活动的;还原后焦点回树', async () => {
    renderSearch();
    fireEvent.contextMenu(tree());
    expectActive(true);
    pressEscape();
    expect(tree().contains(document.activeElement)).toBe(false);
    expectActive(true);
    await settle();
    expect(document.activeElement).toBe(tree());
    expect(tree().hasAttribute('data-menu-open')).toBe(false);
    expectActive(true);
  });

  it('菜单项把焦点移到树外 → 执行后树非活动', async () => {
    renderSearch(() => screen.getByTestId('outside').focus());
    fireEvent.contextMenu(tree());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Act' }));
    await settle();
    await settle();
    expect(document.activeElement).toBe(screen.getByTestId('outside'));
    expectActive(false);
  });
});
