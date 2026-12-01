// 读屏结构语义(真实 Chromium 无障碍树,CDP Accessibility.getFullAXTree):
//  1. 虚拟化列表 / 树的位置信息(命令面板 option、搜索结果树的 level / setsize / posinset);
//  3. 只读 Markdown 预览里表格的编辑控件不可聚焦、不进 AX 树,代码块「复制」保留;
//  4. 活动栏「资源管理器」名称固定,状态在 pressed;
//  5. dock tab 条是 tablist > tab(中间不夹 group);
//  6. 地标:唯一 main 框 dock 区,活动栏 / 侧栏不在 main 里,没有 complementary。
// 见 src/__tests__/screen-reader-structure/。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CDPSession, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { EXPLORER_HIDE, EXPLORER_SHOW, EXPLORER_TOGGLE } from './helpers/explorer';
import { openCommandPalette } from './helpers/palette';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';

/** catalog key 的三语文案。 */
function inAllLocales(key: string): string[] {
  return [en, zh, ko].map((c) => (c as Record<string, string>)[key]!);
}

interface AXValue {
  readonly value?: unknown;
}
interface AXNode {
  readonly nodeId: string;
  readonly ignored: boolean;
  readonly role?: AXValue;
  readonly name?: AXValue;
  readonly properties?: readonly { readonly name: string; readonly value: AXValue }[];
  readonly childIds?: readonly string[];
  readonly parentId?: string;
  readonly backendDOMNodeId?: number;
}

class AXTree {
  readonly byId: Map<string, AXNode>;
  constructor(readonly nodes: readonly AXNode[]) {
    this.byId = new Map(nodes.map((n) => [n.nodeId, n]));
  }
  static async load(cdp: CDPSession): Promise<AXTree> {
    const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: AXNode[] };
    return new AXTree(nodes);
  }
  role(n: AXNode): string {
    return String(n.role?.value ?? '');
  }
  name(n: AXNode): string {
    return String(n.name?.value ?? '');
  }
  prop(n: AXNode, name: string): unknown {
    return n.properties?.find((p) => p.name === name)?.value.value;
  }
  withRole(role: string): AXNode[] {
    return this.nodes.filter((n) => !n.ignored && this.role(n) === role);
  }
  /** 无障碍意义上的子节点:跳过被忽略的节点(读屏看不到它们),取其下第一层未忽略的节点。 */
  children(n: AXNode): AXNode[] {
    const out: AXNode[] = [];
    for (const id of n.childIds ?? []) {
      const c = this.byId.get(id);
      if (!c) continue;
      if (c.ignored) out.push(...this.children(c));
      else out.push(c);
    }
    return out;
  }
  /** 子树里(文档顺序)所有未忽略的某角色节点。 */
  descendants(n: AXNode, role: string): AXNode[] {
    const out: AXNode[] = [];
    for (const id of n.childIds ?? []) {
      const c = this.byId.get(id);
      if (!c) continue;
      if (!c.ignored && this.role(c) === role) out.push(c);
      out.push(...this.descendants(c, role));
    }
    return out;
  }
  /** 未忽略的祖先角色链(近 → 远)。 */
  ancestorRoles(n: AXNode): string[] {
    const out: string[] = [];
    for (let p = n.parentId ? this.byId.get(n.parentId) : undefined; p; p = p.parentId ? this.byId.get(p.parentId) : undefined) {
      if (!p.ignored) out.push(this.role(p));
    }
    return out;
  }
}

/** 取当前页的完整 AX 树(用完即断开 CDP 会话,不拖住关应用)。 */
async function axTree(window: Page): Promise<AXTree> {
  const cdp: CDPSession = await window.context().newCDPSession(window);
  try {
    await cdp.send('Accessibility.enable');
    return await AXTree.load(cdp);
  } finally {
    await cdp.detach();
  }
}

/**
 * aria-setsize / aria-posinset:CDP 的 AXProperty 不含这两项(Chromium 只经平台无障碍 API 暴露),从渲染出的 DOM 读;
 * 角色 / 层级 / 名称从 AX 树核对。
 */
async function positions(items: Locator): Promise<{ setsize: number; posinset: number; level: number | null }[]> {
  return items.evaluateAll((els) =>
    els.map((el) => ({
      setsize: Number(el.getAttribute('aria-setsize')),
      posinset: Number(el.getAttribute('aria-posinset')),
      level: el.hasAttribute('aria-level') ? Number(el.getAttribute('aria-level')) : null,
    })),
  );
}

test('地标:唯一 main 框 dock 区;活动栏 / 侧栏不在 main 里,没有 complementary', async ({ window }) => {
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeVisible({ timeout: 10_000 });
  const ax = await axTree(window);
  expect(ax.withRole('main')).toHaveLength(1);
  expect(ax.withRole('complementary')).toHaveLength(0);
  // 活动栏工具栏与侧栏的文件树都不在 main 里
  const toolbar = ax.withRole('toolbar').find((n) => inAllLocales('menu.view.activity_bar').includes(ax.name(n)));
  expect(toolbar).toBeDefined();
  expect(ax.ancestorRoles(toolbar!)).not.toContain('main');
  const fileTree = ax.withRole('tree')[0];
  expect(fileTree).toBeDefined();
  expect(ax.ancestorRoles(fileTree!)).not.toContain('main');
  // dock 区在 main 里
  expect(await window.locator('main [data-workbench-part="dock"]').count()).toBe(1);
});

test('活动栏资源管理器:名称固定,开 / 关只在 pressed', async ({ window }) => {
  const explorerPressed = async () => {
    const ax = await axTree(window);
    return ax.withRole('button').filter((n) => EXPLORER_TOGGLE.test(ax.name(n))).map((n) => ax.prop(n, 'pressed'));
  };
  await expect(window.getByRole('button', EXPLORER_HIDE)).toBeVisible({ timeout: 10_000 });
  expect(await explorerPressed()).toEqual(['true']);

  await window.getByRole('button', EXPLORER_HIDE).click();
  await expect(window.getByRole('button', EXPLORER_SHOW)).toBeVisible();
  expect(await explorerPressed()).toEqual(['false']);
  // 名称里不出现「显示 / 隐藏」
  const flipping = [...inAllLocales('shell.iconbar.show_explorer'), ...inAllLocales('shell.iconbar.hide_explorer')];
  const ax = await axTree(window);
  expect(ax.withRole('button').filter((n) => flipping.includes(ax.name(n)))).toHaveLength(0);
});

test('dock tab 条:tablist 的子节点都是 tab(中间不夹 group)', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);
  // 再开一个 dock 面板(搜索),dock 里有多个面板 tab
  await waitForTestHooks(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.getByTestId('search-panel')).toBeVisible({ timeout: 10_000 });
  const ax = await axTree(window);
  const dockTablists = ax.withRole('tablist').filter((n) => inAllLocales('shell.tab.dock_tablist').includes(ax.name(n)));
  expect(dockTablists.length).toBeGreaterThan(0);
  const kids = dockTablists.flatMap((n) => ax.children(n));
  expect(kids.length).toBeGreaterThanOrEqual(2);
  expect(kids.map((c) => ax.role(c))).toEqual(kids.map(() => 'tab'));
});

test('命令面板:只挂载可视窗口,option 的 setsize = 结果总数、posinset = 序号;到末项时 posinset = setsize', async ({ window }) => {
  await openCommandPalette(window);
  const options = window.getByRole('listbox').getByRole('option');
  await expect(options.first()).toBeVisible();
  const first = await positions(options);
  const total = first[0]!.setsize;
  // 命令远多于可视行:DOM 里的 option 少于总数,每个 option 仍报全集总数,序号从 1 连续
  expect(first.length).toBeLessThan(total);
  expect(first.map((p) => p.setsize)).toEqual(first.map(() => total));
  expect(first.map((p) => p.posinset)).toEqual(first.map((_, i) => i + 1));
  // AX 树里这些确是 option
  const ax = await axTree(window);
  expect(ax.withRole('option').length).toBe(first.length);
  // 选到最后一项(↑ 从首项循环到末项):活动 option 的序号 = 总数
  await window.keyboard.press('ArrowUp');
  const active = window.locator('[role="option"][aria-selected="true"]');
  await expect(active).toHaveAttribute('aria-posinset', String(total));
  await expect(active).toHaveAttribute('aria-setsize', String(total));
});

test('搜索结果树:文件行 / 匹配行的 level、setsize、posinset', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src/a.ts'), 'export const zebra = 1;\nconst zebra2 = zebra;\n');
  writeFileSync(path.join(workspaceRoot, 'src/b.ts'), 'export const zebra3 = 2;\n');
  await waitForTestHooks(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('zebra');
  const items = window.getByTestId('search-panel').getByRole('tree').getByRole('treeitem');
  await expect(items).toHaveCount(6, { timeout: 15_000 });
  const rows = await positions(items);
  // AX 树的层级与 DOM 一致
  const ax = await axTree(window);
  const searchTree = ax.withRole('tree').find((n) => inAllLocales('panels.search.results_label').includes(ax.name(n)));
  expect(searchTree).toBeDefined();
  expect(ax.descendants(searchTree!, 'treeitem').map((n) => ax.prop(n, 'level'))).toEqual(rows.map((r) => r.level));
  // 文件行:共 2 个文件,依次第 1 / 2 个
  expect(rows.filter((r) => r.level === 1).map((r) => [r.setsize, r.posinset])).toEqual([
    [2, 1],
    [2, 2],
  ]);
  // 匹配行按所在文件分组(文件顺序不定):每组 setsize = 组长、posinset 依次 1..n
  const groups: { setsize: number; posinset: number }[][] = [];
  for (const r of rows) {
    if (r.level === 1) groups.push([]);
    else groups.at(-1)!.push(r);
  }
  expect(groups.map((g) => g.length).sort()).toEqual([1, 3]);
  for (const g of groups) {
    expect(g.map((r) => r.setsize)).toEqual(g.map(() => g.length));
    expect(g.map((r) => r.posinset)).toEqual(g.map((_, i) => i + 1));
  }
});

test('只读 Markdown 预览:表格句柄 / 加行列按钮不可聚焦、不进 AX 树;代码块复制保留', async ({ window, workspaceRoot }) => {
  writeFileSync(
    path.join(workspaceRoot, 'table.md'),
    '# T\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n',
  );
  await openWorkspaceFile(window, ['table.md']);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  const pm = window.locator('main .milkdown .ProseMirror[contenteditable="false"]');
  await expect(pm.locator('table.children')).toBeVisible({ timeout: 10_000 });
  await expect(pm.locator('.milkdown-code-block')).toBeVisible();
  // 句柄在 DOM 里(Crepe 渲染),但不显示
  expect(await pm.locator('.milkdown-table-block .handle').count()).toBeGreaterThan(0);
  // 预览里可聚焦且可见的控件:只剩代码块的「复制」
  const visibleControls = await pm.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('button, [tabindex]:not([tabindex="-1"]), [role="button"]')]
      .filter((el) => el.checkVisibility())
      .map((el) => (el.closest('.milkdown-table-block .handle') ? 'table-handle' : (el.textContent ?? '').trim())),
  );
  expect(visibleControls).toHaveLength(1);
  expect(visibleControls[0]).toMatch(/(复制|Copy|복사)/);
  // Tab 从预览正文出发不会停在表格按钮上
  await pm.focus();
  await window.keyboard.press('Tab');
  expect(await window.evaluate(() => !!document.activeElement?.closest('.milkdown-table-block .handle'))).toBe(false);
  // AX 树里没有表格编辑按钮
  const ax = await axTree(window);
  const tableLabels = new Set(
    (['addRow', 'addCol', 'deleteRow', 'deleteCol', 'rowHandle', 'colHandle', 'alignColLeft', 'alignColCenter', 'alignColRight'] as const).flatMap(
      (k) => inAllLocales(`panels.editor.md.table.${k}`),
    ),
  );
  expect(ax.nodes.filter((n) => !n.ignored && tableLabels.has(ax.name(n))).map((n) => ax.name(n))).toEqual([]);
});
