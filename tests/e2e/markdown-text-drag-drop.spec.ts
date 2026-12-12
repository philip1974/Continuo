// Markdown 编辑模式拖动选中文字插在放下处(第一〇六轮审计 B 组;见 src/__tests__/milkdown-drag-drop/README.md):
//  1. 双击选中粗体词拖到另一段文字后:插在放下处,拖动中不显示块间指示线;保存后紧凑列表不变;一次撤销还原;
//  2. 列表项文字拖到标题末尾:插进标题,不在文件开头新开列表;
//  3. 拖到被拖选区自身中间不执行(第 345 轮 B 组):⌥ 不复制、不按 ⌥ 不多撤销步;拖到选区外照常复制;
//  4. 落点在代码块里同样如此(第 346 轮 A1):选区跨过代码块时不执行,不按 ⌥ 拖进代码块为移动;
//     选区一端在代码块里、移动删除并掉代码块时按 ProseMirror 默认结构化插入(第 347 轮 A1)。
// 拖放用合成的 DragEvent(真实布局下 ProseMirror 按 clientX / Y 求落点),不碰系统剪贴板。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';
const MD = '# Title\n\nFirst para with **bold** word.\n\nSecond para here.\n\n- item one\n- item two\n';

async function openInEdit(window: Page, workspaceRoot: string): Promise<string> {
  const file = path.join(workspaceRoot, 'drag.md');
  writeFileSync(file, MD);
  await openWorkspaceFile(window, ['drag.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

/** 文字在视口里的矩形(编辑区里第一个含它的文本节点)。 */
async function wordBox(window: Page, word: string): Promise<{ x: number; y: number; w: number; h: number }> {
  return window.evaluate(
    ({ pm, word }) => {
      const root = document.querySelector(pm)!;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(word);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + word.length);
        const b = r.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      }
      throw new Error(`not found ${word}`);
    },
    { pm: PM, word },
  );
}

/** 双击选中 word,拖到 target 文字之后放下;返回拖到放下处时块间指示线是否显示。 */
async function dragWordAfter(window: Page, word: string, target: string, copy = false): Promise<boolean> {
  const tb = await wordBox(window, target);
  return dragWordTo(window, word, () => ({ x: tb.x + tb.w + 1, y: tb.y + tb.h / 2 }), copy);
}

/**
 * 双击选中 word,拖到 to(按 word 的矩形求)放下;copy = 按住复制修饰键(mac ⌥,其它 Ctrl)。
 * 返回拖到放下处时块间指示线是否显示。
 */
async function dragWordTo(
  window: Page,
  word: string,
  toOf: (wb: { x: number; y: number; w: number; h: number }) => { x: number; y: number },
  copy = false,
): Promise<boolean> {
  const wb = await wordBox(window, word);
  await window.mouse.dblclick(wb.x + wb.w / 2, wb.y + wb.h / 2);
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toBe(word);
  return dragFromTo(window, { x: wb.x + wb.w / 2, y: wb.y + wb.h / 2 }, toOf(wb), copy);
}

/** 从 from 处(已选中的文字上)拖到 to 放下;返回拖到放下处时块间指示线是否显示。 */
async function dragFromTo(window: Page, from: { x: number; y: number }, to: { x: number; y: number }, copy = false): Promise<boolean> {
  const startEl = await window.evaluateHandle(({ x, y }) => document.elementFromPoint(x, y)!, from);
  const mac = await window.evaluate(() => /Mac/.test(navigator.platform));
  const mods = { altKey: copy && mac, ctrlKey: copy && !mac };
  await startEl.evaluate((el, { from, to, mods }) => {
    const dt = new DataTransfer();
    const opts = (p: { x: number; y: number }): DragEventInit => ({ dataTransfer: dt, bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, ...mods });
    el.dispatchEvent(new DragEvent('dragstart', opts(from)));
    const tgt = document.elementFromPoint(to.x, to.y)!;
    tgt.dispatchEvent(new DragEvent('dragenter', opts(to)));
    tgt.dispatchEvent(new DragEvent('dragover', opts(to)));
    (window as unknown as { __tgt: Element; __dt: DataTransfer }).__tgt = tgt;
    (window as unknown as { __tgt: Element; __dt: DataTransfer }).__dt = dt;
  }, { from, to, mods });
  const indicator = await window.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.milkdown-drop-indicator');
    return !!el && getComputedStyle(el).display !== 'none';
  });
  await startEl.evaluate((el, { to, mods }) => {
    const w = window as unknown as { __tgt: Element; __dt: DataTransfer };
    const opts: DragEventInit = { dataTransfer: w.__dt, bubbles: true, cancelable: true, clientX: to.x, clientY: to.y, ...mods };
    w.__tgt.dispatchEvent(new DragEvent('drop', opts));
    el.dispatchEvent(new DragEvent('dragend', opts));
  }, { to, mods });
  return indicator;
}

async function save(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
}

test('拖动选中的粗体词到另一段文字后:插在放下处、不显示块间线;保存后列表仍紧凑;一次撤销还原', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot);
  expect(await dragWordAfter(window, 'bold', 'here')).toBe(false);
  await expect(window.locator(`${PM} p`, { hasText: 'Second para' })).toHaveText('Second para herebold.');
  await expect(window.locator(`${PM} li`)).toHaveCount(2);
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe('# Title\n\nFirst para with  word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');

  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(window.locator(`${PM} p`, { hasText: 'First para' })).toHaveText('First para with bold word.');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe(MD);
});

const CODE_EDITOR = 'main .cm-content[data-language="typescript"]';

/**
 * 另一组的代码编辑器(x.ts)全选后拖到 Markdown 编辑视图里 target 文字之后放下(CodeMirror 自己的 dragstart 填 dataTransfer:
 * 只有 text/plain)。
 */
async function dragCodeEditorTextAfter(window: Page, target: string): Promise<void> {
  const cm = window.locator(CODE_EDITOR);
  await cm.click();
  await window.keyboard.press('ControlOrMeta+KeyA');
  const tb = await wordBox(window, target);
  const to = { x: tb.x + tb.w + 1, y: tb.y + tb.h / 2 };
  await cm.evaluate((el, to) => {
    const dt = new DataTransfer();
    const r = el.getBoundingClientRect();
    const opts = (x: number, y: number): DragEventInit => ({ dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y });
    el.dispatchEvent(new DragEvent('dragstart', opts(r.x + 5, r.y + 5)));
    const tgt = document.elementFromPoint(to.x, to.y)!;
    tgt.dispatchEvent(new DragEvent('dragenter', opts(to.x, to.y)));
    tgt.dispatchEvent(new DragEvent('dragover', opts(to.x, to.y)));
    tgt.dispatchEvent(new DragEvent('drop', opts(to.x, to.y)));
    el.dispatchEvent(new DragEvent('dragend', opts(to.x, to.y)));
  }, to);
}

test('另一组代码编辑器里的文字拖到 Markdown 编辑视图:与粘贴一样按 Markdown 解析;落在代码块里为纯文本', async ({ window, workspaceRoot }) => {
  const DMD = 'Target para.\n\n```\ncode\n```\n';
  const file = path.join(workspaceRoot, 'd.md');
  writeFileSync(file, DMD);
  writeFileSync(path.join(workspaceRoot, 'x.ts'), '**bold** and # not');
  await openWorkspaceFile(window, ['d.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.splitEditor'));
  await expect(window.locator('.wm-tab-nav')).toHaveCount(2, { timeout: 10_000 });
  await openWorkspaceFile(window, ['x.ts']);
  await expect(window.locator(CODE_EDITOR)).toHaveText('**bold** and # not');
  await expect(window.locator(`${PM}:visible`)).toHaveCount(1);

  await dragCodeEditorTextAfter(window, 'Target para.');
  await expect(window.locator(`${PM} p strong`)).toHaveText('bold');
  await dragCodeEditorTextAfter(window, 'code');
  await window.locator(`${PM} p`).first().click();
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe('Target para.**bold** and # not\n\n```\ncode**bold** and # not\n```\n');
});

test('外部纯文字拖进粗体 / 链接中间:继承落点格式(同粘贴),原格式不被切成两段', async ({ window, workspaceRoot }) => {
  const MMD = 'A **boldword** z [linktext](http://e.com) q.\n';
  const file = path.join(workspaceRoot, 'm.md');
  writeFileSync(file, MMD);
  await openWorkspaceFile(window, ['m.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  for (const word of ['bold', 'link']) {
    const b = await wordBox(window, word);
    const to = { x: b.x + b.w - 0.5, y: b.y + b.h / 2 };
    await window.evaluate((to) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'XYZ');
      const opts: DragEventInit = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: to.x, clientY: to.y };
      const tgt = document.elementFromPoint(to.x, to.y)!;
      tgt.dispatchEvent(new DragEvent('dragenter', opts));
      tgt.dispatchEvent(new DragEvent('dragover', opts));
      tgt.dispatchEvent(new DragEvent('drop', opts));
    }, to);
  }
  await expect(window.locator(`${PM} p strong`)).toHaveText('boldXYZword');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('A **boldXYZword** z [linkXYZtext](http://e.com) q.\n');
});

test('列表项文字拖到标题末尾:插进标题,不在文件开头新开列表', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot);
  expect(await dragWordAfter(window, 'two', 'Title')).toBe(false);
  await expect(window.locator(`${PM} h1`)).toHaveText('Titletwo');
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe('# Titletwo\n\nFirst para with **bold** word.\n\nSecond para here.\n\n- item one\n- item\n');
});

/** 放到 word 自身中间(两半之间)。 */
const selfMiddle = (wb: { x: number; y: number; w: number; h: number }): { x: number; y: number } => ({ x: wb.x + wb.w / 2, y: wb.y + wb.h / 2 });

test('⌥ / Ctrl 拖选中词到自身中间:不复制,文字与选区不变;拖到选区外照常复制', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot);
  const first = window.locator(`${PM} p`, { hasText: 'First para' });
  await dragWordTo(window, 'bold', selfMiddle, true);
  await expect(first).toHaveText('First para with bold word.');
  expect(await window.evaluate(() => document.getSelection()!.toString())).toBe('bold');

  await window.locator(`${PM} h1`).click(); // 先收起选区(在已选中的词上双击会开始拖动而不是重选)
  await dragWordAfter(window, 'bold', 'here', true);
  await expect(window.locator(`${PM} p`, { hasText: 'Second para' })).toHaveText('Second para herebold.');
  await expect(first).toHaveText('First para with bold word.');
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe('# Title\n\nFirst para with **bold** word.\n\nSecond para here**bold**.\n\n- item one\n- item two\n');
});

test('不按 ⌥ 拖选中词到自身中间:不产生撤销步(一次撤销即撤掉之前的输入)', async ({ window, workspaceRoot }) => {
  await openInEdit(window, workspaceRoot);
  const first = window.locator(`${PM} p`, { hasText: 'First para' });
  const wb = await wordBox(window, 'word.');
  await window.mouse.click(wb.x + wb.w - 1, wb.y + wb.h / 2);
  await window.keyboard.press('End');
  await window.keyboard.type('Q');
  await expect(first).toHaveText('First para with bold word.Q');
  await dragWordTo(window, 'bold', selfMiddle);
  await expect(first).toHaveText('First para with bold word.Q');
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(first).toHaveText('First para with bold word.');
});

const CODE_MD = 'Alpha para.\n\n```\ncode\n```\n\nOmega para.\n';
const CODE_LINE = `${PM} .milkdown-code-block .cm-line`;

async function openCodeDoc(window: Page, workspaceRoot: string): Promise<string> {
  const file = path.join(workspaceRoot, 'code.md');
  writeFileSync(file, CODE_MD);
  await openWorkspaceFile(window, ['code.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(CODE_LINE)).toHaveText('code', { timeout: 10_000 });
  return file;
}

/** 代码块 `code` 第 offset 个字符前(默认中间 co|de)的视口坐标。 */
async function codeMiddle(window: Page, offset = 2): Promise<{ x: number; y: number }> {
  return window.locator(CODE_LINE).evaluate((line, offset) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    const n = walker.nextNode()!;
    const r = document.createRange();
    r.setStart(n, offset);
    r.setEnd(n, offset);
    const b = r.getBoundingClientRect();
    return { x: b.x, y: b.y + b.height / 2 };
  }, offset);
}

// 落点在代码块里(drop 由 Crepe 代码块内嵌的 CodeMirror 接收,第 346 轮 A1)
test('选区跨过代码块拖到代码块中间:不执行(⌥ 与否),代码块与文档不变', async ({ window, workspaceRoot }) => {
  await openCodeDoc(window, workspaceRoot);
  const alpha = await wordBox(window, 'Alpha');
  const omega = await wordBox(window, 'Omega para.');
  await window.mouse.click(alpha.x + 1, alpha.y + alpha.h / 2);
  await window.keyboard.press('Home');
  await window.keyboard.down('Shift');
  await window.mouse.click(omega.x + omega.w + 2, omega.y + omega.h / 2);
  await window.keyboard.up('Shift');
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toContain('Omega para.');
  for (const copy of [false, true]) {
    await dragFromTo(window, { x: alpha.x + alpha.w / 2, y: alpha.y + alpha.h / 2 }, await codeMiddle(window), copy);
    await expect(window.locator(CODE_LINE)).toHaveText('code');
    await expect(window.locator(CODE_LINE)).toHaveCount(1);
    await expect(window.locator(`${PM} p`, { hasText: 'Alpha' })).toHaveText('Alpha para.');
  }
});

test('双击选中文字不按 ⌥ 拖进代码块:移动(原处删除),一次撤销还原', async ({ window, workspaceRoot }) => {
  const file = await openCodeDoc(window, workspaceRoot);
  const to = await codeMiddle(window);
  await dragWordTo(window, 'para', () => to);
  await expect(window.locator(CODE_LINE)).toHaveText('coparade');
  await expect(window.locator(`${PM} p`, { hasText: 'Alpha' })).toHaveText('Alpha .');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('Alpha .\n\n```\ncoparade\n```\n\nOmega para.\n');
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect(window.locator(CODE_LINE)).toHaveText('code');
  await expect(window.locator(`${PM} p`, { hasText: 'Alpha' })).toHaveText('Alpha para.');
});

test('选区起点在段落、终点在代码块里,不按 ⌥ 拖到代码块内选区之后:代码块保留(同 ProseMirror 默认结构化插入)', async ({ window, workspaceRoot }) => {
  const file = await openCodeDoc(window, workspaceRoot);
  const code = await codeMiddle(window);
  await window.mouse.click(code.x, code.y);
  const para = await wordBox(window, 'para.');
  await window.keyboard.down('Shift');
  await window.mouse.click(para.x + 0.5, para.y + para.h / 2);
  await window.keyboard.up('Shift');
  // 选区终点在代码块的 CodeMirror 里,DOM 选区表示不了(锚点落在代码块节点前):只看头端落在 `Alpha |para.`
  await expect
    .poll(() => window.evaluate(() => [document.getSelection()!.focusNode?.textContent, document.getSelection()!.focusOffset]))
    .toEqual(['Alpha para.', 6]);
  await dragFromTo(window, { x: para.x + para.w / 2, y: para.y + para.h / 2 }, await codeMiddle(window, 3));
  await expect(window.locator(`${PM} p`, { hasText: 'Alpha' })).toHaveText('Alpha dpara.');
  await expect(window.locator(CODE_LINE)).toHaveText('coe');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('Alpha dpara.\n\n```\ncoe\n```\n\nOmega para.\n');
});
