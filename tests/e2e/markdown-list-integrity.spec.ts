// Markdown 编辑模式里列表的结构编辑不改坏文件(第九十四轮审计 B 组;见 src/__tests__/milkdown-list-integrity/README.md):
//  1. 粘贴有序列表文字进无序列表后 ⌥↓ 移动列表项:标题仍是 `##`,列表类型不被静默改掉;
//  2. 跨相邻的有序 + 无序子列表复制,粘到列表项里:粘贴成功、无页面错误;
//  3. 缩进代码块后空一行接起始号非 1 的有序列表:显示为列表,编辑后不写出 `3\.`;
//  4. 4× CPU 节流下回车后 0ms 按下的字落在光标处;
//  5. 拖动有序项到紧凑无序列表首项:转成有序后仍紧凑;选区从列表延伸到表头复制粘贴有结果(第九十五轮审计 A 组)。
// 剪贴板用合成的 copy / paste 事件(DataTransfer),不碰系统剪贴板。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

async function save(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
}

/** 列表项的首段(列表项本身的文字还含序号 / 圆点)。 */
function itemText(window: Page, text?: string, list = 'li'): Locator {
  return window.locator(`${PM} ${list} > .children p`, text === undefined ? {} : { hasText: new RegExp(`^${text}$`) });
}

/** 点在元素文字末尾(右缘内侧)再按 End。 */
async function caretAtEnd(window: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await window.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await window.keyboard.press('End');
}

/** DOM 选区:从含 a 的文字里 a 之后,到含 b 的文字里 b 之后(同拖选)。 */
async function selectBetween(window: Page, a: string, b: string): Promise<void> {
  await window.evaluate(
    ({ pm, a, b }) => {
      const root = document.querySelector(pm) as HTMLElement;
      root.focus();
      const find = (needle: string): [Node, number] => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i >= 0) return [n, i + needle.length];
        }
        throw new Error(`not found ${needle}`);
      };
      const [an, ao] = find(a);
      const [bn, bo] = find(b);
      document.getSelection()!.setBaseAndExtent(an, ao, bn, bo);
    },
    { pm: PM, a, b },
  );
}

/** DOM 光标放在文字恰为 text 的最后一个文字节点的第 offset 个字符后(缺省末尾),等编辑器读到选区。 */
async function caretIn(window: Page, text: string, offset = text.length): Promise<void> {
  await window.evaluate(
    ({ pm, text, offset }) => {
      const root = document.querySelector(pm) as HTMLElement;
      root.focus();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let hit: Node | null = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent === text) hit = n;
      if (!hit) throw new Error(`not found ${text}`);
      (hit.parentElement as HTMLElement).scrollIntoView({ block: 'center' });
      document.getSelection()!.setBaseAndExtent(hit, offset, hit, offset);
    },
    { pm: PM, text, offset },
  );
  await window.waitForTimeout(200);
}

/** 向焦点元素派发 copy 事件,取编辑器写进去的剪贴板数据(不碰系统剪贴板)。 */
async function copy(window: Page): Promise<Record<string, string>> {
  return window.evaluate(() => {
    const dt = new DataTransfer();
    document.activeElement!.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    return Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)]));
  });
}

/** 向焦点元素派发带剪贴板数据的 paste 事件(不碰系统剪贴板)。 */
async function paste(window: Page, data: Record<string, string>): Promise<void> {
  await window.evaluate((d) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(d)) dt.setData(k, v);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);
}

test('粘贴有序列表文字进无序列表后 ⌥↓ 移动列表项:标题仍是 `##`,列表仍是无序', async ({ window, workspaceRoot }) => {
  const errors: string[] = [];
  window.on('pageerror', (e) => errors.push(e.message));
  const file = await openInEdit(window, workspaceRoot, 'paste.md', '## Title\n\n- aaa\n- bbb\n- ccc\n');
  await caretIn(window, 'aaa', 2);
  await paste(window, { 'text/plain': '1. n1\n2. n2' });
  await expect(itemText(window, 'n2a')).toBeVisible();
  await expect(window.locator(`${PM} .label.ordered`)).toHaveCount(0);
  await caretIn(window, 'aan1');
  await window.keyboard.press('Alt+ArrowDown');
  await expect(itemText(window).first()).toHaveText('n2a');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('## Title\n\n- n2a\n- aan1\n- bbb\n- ccc\n');
  expect(errors).toEqual([]);
});

test('跨相邻的有序 + 无序子列表复制,粘到列表项里:粘贴成功、无页面错误', async ({ window, workspaceRoot }) => {
  const errors: string[] = [];
  window.on('pageerror', (e) => errors.push(e.message));
  const file = await openInEdit(window, workspaceRoot, 'sub.md', '- p\n\n  1. o1\n  2. o2\n\n  - c1\n  - c2\n- q\n');
  await selectBetween(window, 'o', 'c1');
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toContain('o2');
  const data = await copy(window);
  expect(data['text/html']).toContain('data-pm-slice');
  await caretIn(window, 'q');
  await paste(window, data);
  await expect(window.locator(`${PM} li > .children p`, { hasText: /^o2$/ })).toHaveCount(2);
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/^- q\n(?: {2}.*\n)*? {2}\d+\. o2\n/m);
  expect((await readFile(file, 'utf8')).match(/c1/g)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('缩进代码块后空一行接起始号 3 的有序列表:显示为列表,编辑后不写出 `3\\.`', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'code.md', '    code\n\n3. item\n');
  const item = itemText(window, 'item', 'ol li');
  await expect(item).toBeVisible();
  await expect(window.locator(`${PM} .label.ordered`)).toHaveText('3.');
  await caretAtEnd(window, item);
  await window.keyboard.type('X');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/\n3\. itemX\n$/);
  expect(await readFile(file, 'utf8')).not.toContain('3\\.');
});

test('4× CPU 节流:列表回车后 0ms 按下的字落在光标处', async ({ window, electronApp, workspaceRoot }) => {
  const items = Array.from({ length: 400 }, (_, i) => `- item ${i} ${'lorem ipsum '.repeat(4).trim()}`);
  const file = await openInEdit(window, workspaceRoot, 'enter.md', `${items.join('\n')}\n- w\n`);
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  try {
    for (let k = 0; k < 6; k++) {
      await caretIn(window, k === 0 ? 'w' : `${k - 1}y`);
      await electronApp.evaluate(({ BrowserWindow }, ch) => {
        const wc = BrowserWindow.getAllWindows()[0]!.webContents;
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
        wc.sendInputEvent({ type: 'char', keyCode: '\r' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
        wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
        wc.sendInputEvent({ type: 'char', keyCode: ch });
        wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
      }, String(k));
      await window.waitForTimeout(150);
      await window.keyboard.type('y');
      await expect(itemText(window).last()).toHaveText(`${k}y`);
    }
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/\n- w\n- 0y\n- 1y\n- 2y\n- 3y\n- 4y\n- 5y\n$/);
});

// 第九十五轮审计 A 组:无序列表因首项有序整个转成有序时,上游一律设成松散 → 紧凑列表保存后项间多出空行
test('拖动有序项到紧凑无序列表首项:整个列表转成有序、保存后仍紧凑', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'drag.md', '- b1\n- b2\n\nmid\n\n1. o1\n2. o2\n');
  await itemText(window, 'o2').hover();
  const handle = window.locator('main .milkdown .milkdown-block-handle');
  await expect(handle).toHaveAttribute('data-show', 'true');
  // 手柄整体可拖(plugin-block 设 draggable),从拖动图标按下
  const grip = handle.locator('.operation-item').last();
  const target = itemText(window, 'b1');
  const box = (await target.boundingBox())!;
  await grip.dragTo(target, { targetPosition: { x: Math.min(20, box.width / 2), y: 2 } });
  await expect(window.locator(`${PM} .label.ordered`).first()).toBeVisible();
  await expect(itemText(window).first()).toHaveText('o2');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/^1\. o2\n2\. b1\n3\. b2\n\nmid\n/);
});

// 第九十五轮审计 A 组:切片里的表格只有表头行,默认粘贴补出没有格的数据行 → 事务被拦下,粘贴静默无反应
test('选区从列表延伸到表格表头第一格复制,粘到别处:粘贴有结果,表格补一行空数据行', async ({ window, workspaceRoot }) => {
  const errors: string[] = [];
  window.on('pageerror', (e) => errors.push(e.message));
  const file = await openInEdit(window, workspaceRoot, 'th.md', '- item one\n\n| hx1 | hx2 |\n| --- | --- |\n| a | b |\n\nend\n');
  await selectBetween(window, 'item', 'hx');
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toContain('one');
  const data = await copy(window);
  expect(data['text/html']).toContain('data-pm-slice');
  await caretIn(window, 'end');
  // 表格块的 DOM 里一张表格不止一个 <table>:按 <table> 个数增加判断多出一张表格
  const tables = window.locator(`${PM} table`);
  const before = await tables.count();
  await paste(window, data);
  await expect.poll(() => tables.count()).toBe(before * 2);
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/\n\| hx +\|\n\| *:?-+:? *\|\n\| +\|\n/);
  expect(errors).toEqual([]);
});
