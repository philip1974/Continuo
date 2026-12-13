// 资源管理器树内拖动状态(BDD: src/__tests__/explorer-dropzone/ 「拖动状态」):
//   - 拖动途中源行被虚拟列表卸载后取消 → 下一次 Finder 拖入仍是外部导入(写入目标目录、单个文件常驻打开),不弹「移动」;
//   - 拖动开始不改选中(VSCode):拖未选中的行再取消,原多选不变。
// 树内拖动用真实鼠标;Finder 拖入在渲染进程构造带 File 的 DataTransfer 派发(真实 Finder 拖放 Playwright 驱动不了)。
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_TABS } from './helpers/editor';
import { expandTreeItem } from './helpers/explorer';

const MULTI_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';
const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);
const selectedRows = (window: Page) =>
  window
    .locator('[role=treeitem][aria-selected="true"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('title')));

/** 真实鼠标在 from 上按下并拖出一段(拖动开始),返回起点。 */
async function startDrag(window: Page, from: Locator): Promise<void> {
  const a = (await from.boundingBox())!;
  await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await window.mouse.down();
  for (let i = 1; i <= 6; i += 1) await window.mouse.move(a.x + a.width / 2 + i * 3, a.y + a.height / 2 + i * 2);
}

/** 拖到状态栏(不接受放下)松手 = 取消。 */
async function cancelDragOverStatusBar(window: Page): Promise<void> {
  const bar = (await window.locator('[data-workbench-part="statusbar"]').first().boundingBox())!;
  for (let i = 1; i <= 6; i += 1) await window.mouse.move(bar.x + 40 + i * 4, bar.y + bar.height / 2);
  await window.mouse.up();
}

async function dropForeignFileOn(window: Page, title: string, name: string, content: string): Promise<void> {
  await window.evaluate(
    ({ title, name, content }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([content], name));
      const row = document.querySelector(`[role=treeitem][title="${title}"]`)!;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        row.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }
    },
    { title, name, content },
  );
}

test('拖动途中源行被虚拟列表卸载后取消,下一次 Finder 拖入仍按外部导入(不弹「移动」、不动旧文件,单个文件常驻打开)', async ({
  window,
  workspaceRoot,
}) => {
  const big = path.join(workspaceRoot, 'big');
  const aaa = path.join(workspaceRoot, 'aaa');
  mkdirSync(big);
  mkdirSync(aaa);
  for (let i = 0; i < 150; i += 1) writeFileSync(path.join(big, `f${String(i).padStart(3, '0')}.txt`), `${i}\n`);
  const f000 = path.join(big, 'f000.txt');

  await expect(rowOf(window, aaa)).toBeVisible({ timeout: 10_000 });
  await expandTreeItem(window, 'big');
  await expect(rowOf(window, f000)).toBeVisible({ timeout: 10_000 });

  await startDrag(window, rowOf(window, f000));
  // 拖动途中滚到底:源行被虚拟列表卸载
  await window.evaluate(() => {
    let el: HTMLElement | null = document.querySelector('[role=tree]');
    while (el !== null && el.scrollHeight <= el.clientHeight) el = el.parentElement;
    if (el !== null) el.scrollTop = el.scrollHeight;
  });
  await expect(rowOf(window, f000)).toHaveCount(0);
  await cancelDragOverStatusBar(window);

  // 滚回顶,从 Finder 拖一个文件到 aaa
  await window.evaluate(() => {
    let el: HTMLElement | null = document.querySelector('[role=tree]');
    while (el !== null && el.scrollHeight <= el.clientHeight) el = el.parentElement;
    if (el !== null) el.scrollTop = 0;
  });
  await expect(rowOf(window, aaa)).toBeVisible();
  await dropForeignFileOn(window, aaa, 'dropped.txt', 'from finder');

  await expect.poll(() => exists(path.join(aaa, 'dropped.txt')), { timeout: 10_000 }).toBe(true);
  expect(await readFile(path.join(aaa, 'dropped.txt'), 'utf8')).toBe('from finder');
  await expect(window.getByRole('dialog')).toHaveCount(0);
  expect(await exists(f000)).toBe(true);
  expect(await exists(path.join(aaa, 'f000.txt'))).toBe(false);
  // 单个文件导入 → 常驻打开(VSCode explorer.autoOpenDroppedFile)
  const tabs = window.locator('[data-editor-panel-root]').first().getByRole('tablist', { name: EDITOR_TABS });
  await expect(tabs.getByRole('tab', { name: /^dropped\.txt/ })).toHaveAttribute('title', path.join(aaa, 'dropped.txt'));
});

// 第 315 轮:Finder 拖入途中滚动树,光标下的行被虚拟列表卸载 → 该行的 dragleave 发给已脱离文档的节点、冒泡不到资源管理器,
// 进入 / 离开计数偏高;修前离开窗口 / Esc / 放到别处后「放下以上传到 X」覆盖层一直不消失。
const DROP_OVERLAY = /^(放下以上传到|Drop to upload to|여기에 드롭하여)/;
for (const ending of ['leave-window', 'escape', 'drop-elsewhere', 'drop-on-row'] as const) {
  test(`Finder 拖入途中滚动树(光标下的行被卸载)后 ${ending} → 覆盖层消失`, async ({ window, workspaceRoot }) => {
    for (let i = 0; i < 150; i += 1) writeFileSync(path.join(workspaceRoot, `f${String(i).padStart(3, '0')}.txt`), `${i}\n`);
    const f000 = path.join(workspaceRoot, 'f000.txt');
    await expect(rowOf(window, f000)).toBeVisible({ timeout: 10_000 });
    const overlay = window.getByText(DROP_OVERLAY);

    await window.evaluate(
      ({ f000, ending }) => {
        const dt = new DataTransfer();
        dt.items.add(new File(['from finder'], 'dropped.txt'));
        const fire = (target: EventTarget, type: string, relatedTarget: EventTarget | null = null) =>
          target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget }));
        const oldRow = document.querySelector(`[role=treeitem][title="${f000}"]`)!;
        fire(oldRow, 'dragenter');
        fire(oldRow, 'dragover');
        (window as unknown as { __dropTest: unknown }).__dropTest = { dt, oldRow, ending };
      },
      { f000, ending },
    );
    await expect(overlay).toBeVisible();
    await window.evaluate(() => {
      let el: HTMLElement | null = document.querySelector('[role=tree]');
      while (el !== null && el.scrollHeight <= el.clientHeight) el = el.parentElement;
      if (el !== null) el.scrollTop += 2500;
    });
    await expect(rowOf(window, f000)).toHaveCount(0);
    await window.evaluate(() => {
      const { dt, oldRow, ending } = (window as unknown as { __dropTest: { dt: DataTransfer; oldRow: Element; ending: string } })
        .__dropTest;
      const fire = (target: EventTarget, type: string, relatedTarget: EventTarget | null = null) =>
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget }));
      const rows = [...document.querySelectorAll('[role=treeitem]')];
      const newRow = rows[Math.floor(rows.length / 2)]!;
      // Chromium 顺序:新行 dragenter → 旧行(已脱离文档)dragleave → 之后在新行上结束
      fire(newRow, 'dragenter', oldRow);
      fire(oldRow, 'dragleave', newRow);
      fire(newRow, 'dragover');
      if (ending === 'drop-on-row') {
        fire(newRow, 'drop');
      } else if (ending === 'drop-elsewhere') {
        const bar = document.querySelector('[data-workbench-part="statusbar"]')!;
        fire(newRow, 'dragleave', bar);
        fire(bar, 'dragenter', newRow);
        fire(bar, 'dragover');
        fire(bar, 'drop');
      } else {
        // 拖出窗口 / Esc 取消:浏览器只向当前元素派 dragleave(relatedTarget 为空)
        fire(newRow, 'dragleave');
      }
    });
    if (ending === 'escape') await window.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    if (ending === 'drop-on-row') {
      // 正常放下不回归:文件导入到工作区根(落在根下的文件行 → 根)
      await expect.poll(() => exists(path.join(workspaceRoot, 'dropped.txt')), { timeout: 10_000 }).toBe(true);
    }
  });
}

// 第 316 轮:标题栏「⋯」菜单 DOM 上 portal 到 body、React 树上是资源管理器后代,其 dragenter / dragleave 经 React 冒泡到面板;
// 修前菜单 → 树时菜单的 dragleave(relatedTarget 是行)把刚进入的行减回 0,之后覆盖层与落点高亮不再出现。
test('「⋯」菜单开着时 Finder 拖入:经过菜单回到树,覆盖层与落点高亮出现', async ({ window, workspaceRoot }) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = path.join(workspaceRoot, 'src');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await window
    .locator('aside[data-workbench-part="sidebar"]')
    .getByRole('button', { name: /^(更多操作|More Actions|기타 작업)…$/ })
    .click();
  await expect(window.getByRole('menu')).toBeVisible();

  await window.evaluate(
    ({ readme, src }) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['from finder'], 'dropped.txt'));
      const fire = (target: EventTarget, type: string, relatedTarget: EventTarget | null = null) =>
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget }));
      const rowA = document.querySelector(`[role=treeitem][title="${readme}"]`)!;
      const rowB = document.querySelector(`[role=treeitem][title="${src}"]`)!;
      const item = document.querySelector('[role=menu] [role=menuitem]')!;
      fire(rowA, 'dragenter');
      fire(rowA, 'dragover');
      // 树 → 菜单 → 树(Chromium 顺序:新元素 dragenter 在旧元素 dragleave 之前)
      fire(item, 'dragenter', rowA);
      fire(rowA, 'dragleave', item);
      fire(item, 'dragover');
      fire(rowB, 'dragenter', item);
      fire(item, 'dragleave', rowB);
      fire(rowB, 'dragover');
    },
    { readme, src },
  );
  await expect(window.getByText(DROP_OVERLAY)).toBeVisible();
  await expect
    .poll(() =>
      window
        .locator('[role=treeitem]')
        .evaluateAll((els) => els.filter((el) => el.classList.contains('bg-accent/30')).map((el) => el.getAttribute('title'))),
    )
    .toEqual([src]);

  // 拖出窗口:覆盖层与高亮消失
  await window.evaluate((src) => {
    const row = document.querySelector(`[role=treeitem][title="${src}"]`)!;
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'x.txt'));
    row.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, src);
  await expect(window.getByText(DROP_OVERLAY)).toHaveCount(0);
});

test('拖动开始不改选中:选中 a、再多选 b,拖未选中的 README 后取消 → 选中仍是 a、b', async ({ window, workspaceRoot }) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const a = path.join(workspaceRoot, 'src', 'a.ts');
  const b = path.join(workspaceRoot, 'src', 'b.ts');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, a)).toBeVisible();

  await rowOf(window, a).click();
  await rowOf(window, b).click({ modifiers: [MULTI_KEY] });
  await expect.poll(() => selectedRows(window)).toEqual([a, b]);

  await startDrag(window, rowOf(window, readme));
  await cancelDragOverStatusBar(window);
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => selectedRows(window)).toEqual([a, b]);
});
