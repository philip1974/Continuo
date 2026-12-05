// 从 Finder 拖磁盘文件进来(BDD: src/__tests__/os-file-drop/):不按 ⇧ → 打开被拖文件、当前文档不变(修前:代码编辑器 / Markdown 源码
// 把文件**内容**插到文档开头,编辑视图 / png / 编辑区以外什么都不发生);⇧ → 插入路径 / 链接。
// 真实 Finder 拖放 Playwright 驱动不了:<input type=file> 取得带磁盘路径的 File,构造 DataTransfer 派发 drop(同 markdown-image-paste)。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_SOURCE,
  EDITOR_TABS,
  FLOATING_EDITOR_LAYOUT,
  editorModeButton,
  floatEditorOverTerminal,
  openWorkspaceFile,
} from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6360f8cfc0000003010100c9fe92ef0000000049454e44ae426082',
  'hex',
);

let outside = '';
test.beforeEach(() => {
  outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-finder-'));
  writeFileSync(path.join(outside, 'notes.txt'), 'NOTES FILE CONTENT\n');
  writeFileSync(path.join(outside, 'other.txt'), 'OTHER FILE CONTENT\n');
  writeFileSync(path.join(outside, 'pic.png'), PNG);
});
test.afterEach(() => {
  rmSync(outside, { recursive: true, force: true });
});

const groups = (window: Page) => window.locator('[data-editor-panel-root]');
const tabNames = (window: Page) =>
  groups(window)
    .nth(0)
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab')
    .evaluateAll((els) =>
      els.map((el) => (el.getAttribute('title') ?? '').replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop()),
    );
const activeTabName = (window: Page) =>
  groups(window)
    .nth(0)
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab', { selected: true })
    .getAttribute('title')
    .then((t) => t?.replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop());

/** 模拟从 Finder 把 files(磁盘路径)拖到 target 上放下。 */
/**
 * opts.at:放在这个页面坐标上(事件派发给该点最上层的元素,同真实拖放:先 dragenter,隔两帧重新命中再 dragover / drop ——
 * 右键菜单开着时 dragenter 关闭菜单、body 指针事件恢复后才命中实际元素),不给则派发给 target、坐标在 target 左上附近
 *(target 在编辑器组里时取组的中央,不落在拆分边缘)。
 */
async function finderDrop(
  window: Page,
  target: Locator,
  files: string[],
  opts: { shiftKey?: boolean; at?: { x: number; y: number } } = {},
): Promise<void> {
  await window.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'e2e-finder-drop';
    input.style.display = 'none';
    document.body.append(input);
  });
  await window.locator('#e2e-finder-drop').setInputFiles(files);
  const box = (await target.boundingBox())!;
  await target.evaluate(
    async (el, at) => {
      const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
      const dt = new DataTransfer();
      for (const f of Array.from(input.files!)) dt.items.add(f);
      input.remove();
      const init = { dataTransfer: dt, clientX: at.x, clientY: at.y, shiftKey: at.shiftKey, bubbles: true, cancelable: true };
      let hit: Element = el;
      if (!at.hitTest) {
        // 落在编辑器组里:坐标取组的中央(组的边缘 = 拆分,同 VSCode editorDropTarget),事件仍派发给 target
        const group = el.closest('[data-editor-panel-root]');
        if (group !== null) {
          const r = group.getBoundingClientRect();
          init.clientX = r.left + r.width / 2;
          init.clientY = r.top + r.height / 2;
        }
      }
      if (at.hitTest) {
        (document.elementFromPoint(at.x, at.y) ?? el).dispatchEvent(new DragEvent('dragenter', init));
        for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
        hit = document.elementFromPoint(at.x, at.y) ?? el;
        hit.dispatchEvent(new DragEvent('dragenter', init));
      }
      hit.dispatchEvent(new DragEvent('dragover', init));
      hit.dispatchEvent(new DragEvent('drop', init));
    },
    opts.at
      ? { ...opts.at, shiftKey: opts.shiftKey ?? false, hitTest: true }
      : { x: box.x + Math.min(40, box.width / 2), y: box.y + Math.min(20, box.height / 2), shiftKey: opts.shiftKey ?? false, hitTest: false },
  );
}

test('代码编辑器:拖入 txt / png / 多个文件 → 全部打开(png 为图片预览),当前文档不变;⇧ 拖入 → 插入路径、不打开', async ({
  window,
  workspaceRoot,
}) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator('main .cm-content').first();
  await expect(cm).toContainText('export const a = 1;');

  await finderDrop(window, cm, [path.join(outside, 'notes.txt')]);
  await expect.poll(() => tabNames(window)).toEqual(['a.ts', 'notes.txt']);
  await expect.poll(() => activeTabName(window)).toBe('notes.txt');
  await expect(window.locator('main .cm-content').first()).toContainText('NOTES FILE CONTENT');

  // 回到 a.ts:内容没被插入任何东西、不脏
  await groups(window).getByRole('tab', { name: /a\.ts/ }).first().click();
  await expect(cm).toHaveText('export const a = 1;');
  expect(readFileSync(a, 'utf8')).toBe('export const a = 1;\n');

  await finderDrop(window, window.locator('main .cm-content').first(), [path.join(outside, 'pic.png')]);
  await expect.poll(() => activeTabName(window)).toBe('pic.png');
  await expect(groups(window).locator('img').first()).toBeVisible({ timeout: 10_000 });

  await groups(window).getByRole('tab', { name: /a\.ts/ }).first().click();
  await finderDrop(window, window.locator('main .cm-content').first(), [path.join(outside, 'other.txt'), path.join(outside, 'notes.txt')]);
  await expect.poll(() => tabNames(window)).toEqual(['a.ts', 'notes.txt', 'pic.png', 'other.txt']);
  await expect.poll(() => activeTabName(window)).toBe('other.txt');

  await groups(window).getByRole('tab', { name: /a\.ts/ }).first().click();
  await finderDrop(window, window.locator('main .cm-content').first(), [path.join(outside, 'notes.txt')], { shiftKey: true });
  await expect(window.locator('main .cm-content').first()).toContainText(path.join(outside, 'notes.txt'));
  await expect.poll(() => activeTabName(window)).toBe('a.ts');
  expect(await tabNames(window)).toEqual(['a.ts', 'notes.txt', 'pic.png', 'other.txt']);
});

test('Markdown 源码 / 编辑视图:拖入 txt → 打开、文档不变;源码视图 ⇧ → 插入相对文档的链接', async ({ window, workspaceRoot }) => {
  const md = path.join(workspaceRoot, 'README.md');
  await openWorkspaceFile(window, ['README.md']);

  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  const cm = window.locator('main .cm-content').first();
  await expect(cm).toContainText('# Test Workspace');
  await finderDrop(window, cm, [path.join(outside, 'notes.txt')]);
  await expect.poll(() => activeTabName(window)).toBe('notes.txt');
  expect(readFileSync(md, 'utf8')).toBe('# Test Workspace\n');

  await groups(window).getByRole('tab', { name: /README\.md/ }).first().click();
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror').first();
  await expect(pm).toContainText('Test Workspace', { timeout: 10_000 });
  await finderDrop(window, pm, [path.join(outside, 'other.txt')]);
  await expect.poll(() => activeTabName(window)).toBe('other.txt');
  expect(readFileSync(md, 'utf8')).toBe('# Test Workspace\n');

  await groups(window).getByRole('tab', { name: /README\.md/ }).first().click();
  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  await expect(cm).toContainText('# Test Workspace');
  await finderDrop(window, window.locator('main .cm-content').first(), [path.join(outside, 'notes.txt')], { shiftKey: true });
  const rel = path.relative(workspaceRoot, path.join(outside, 'notes.txt')).split(path.sep).join('/');
  await expect(window.locator('main .cm-content').first()).toContainText(`[text](${rel})`);
  await expect.poll(() => activeTabName(window)).toBe('README.md');
});

// 编辑器组浮动盖在终端上:落点是最上层的浮动组,不是下面的终端(VSCode 终端只收落在终端自身 DOM 上的拖放)。
// 浮动组只来自旧布局恢复(dock 已关掉浮动入口),用预置布局构造。
test.describe(() => {
  test.use({ dockLayout: FLOATING_EDITOR_LAYOUT });
  test('编辑器组浮在终端上 → 拖到浮动组在浮动组打开,不插进下面的终端', async ({ window }) => {
    await openWorkspaceFile(window, ['README.md']);
    await waitForTestHooks(window);
    const at = await floatEditorOverTerminal(window);
    const notes = path.join(outside, 'notes.txt');
    await finderDrop(window, groups(window).first(), [notes], { at });
    await expect.poll(() => tabNames(window)).toEqual(['README.md', 'notes.txt']);
    await window.waitForTimeout(300);
    const flat = (await window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '')).replace(/\n/g, '');
    expect(flat).not.toContain(notes);
  });
});

// 终端右键菜单(Radix 模态菜单)开着时 body pointer-events:none,该点命中只剩 <html>:此前终端据此不接管,
// 落到窗口级 drop —— 文件在编辑器打开(文件夹则替换工作区)。拖到终端应照常插进终端。
test('终端右键菜单开着时从 Finder 拖到终端 → 插进终端,不在编辑器打开', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]');
  await expect(host).toBeVisible({ timeout: 15_000 });
  const terminalText = () => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');
  await expect.poll(terminalText, { timeout: 15_000 }).not.toBe('');
  await host.click({ button: 'right', position: { x: 20, y: 20 } });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  expect(await window.evaluate(() => document.body.style.pointerEvents)).toBe('none');
  const [h, m] = [(await host.boundingBox())!, (await menu.boundingBox())!];
  const at = { x: h.x + h.width - 30, y: h.y + h.height - 30 };
  expect(at.x > m.x + m.width || at.y > m.y + m.height).toBe(true); // 落点不在菜单上
  const notes = path.join(outside, 'notes.txt');
  await finderDrop(window, host, [notes], { at });
  await expect.poll(async () => (await terminalText()).replace(/\n/g, ''), { timeout: 10_000 }).toContain(notes);
  // 拖入一进窗口菜单即关闭(同 VSCode 原生菜单);切回编辑器(与终端同 dock 组):没有打开 notes.txt
  await expect(menu).toBeHidden();
  await window.locator('.dv-tab').filter({ hasText: /^(编辑器|Editor|편집기)$/ }).click();
  await expect.poll(() => tabNames(window)).toEqual(['README.md']);
});

// 拆分终端各自在同一文档挂捕获监听,接管的终端 stopImmediatePropagation 后另一个收不到 dragover / drop:
// 修前从一个终端拖到另一个时两个都高亮,从 Finder 放下(无 dragend)后另一个的高亮一直留着。
test('拆分的两个终端之间拖动 Finder 文件 → 同时只有一个放置高亮;放下后无残留', async ({ window }) => {
  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  const hosts = window.locator('[data-terminal-drop-zone]');
  await expect(hosts).toHaveCount(1, { timeout: 15_000 });
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.terminal.split'))).toBe(true);
  await expect(hosts).toHaveCount(2, { timeout: 15_000 });
  await window.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'e2e-finder-drop';
    input.style.display = 'none';
    document.body.append(input);
  });
  await window.locator('#e2e-finder-drop').setInputFiles([path.join(outside, 'notes.txt')]);
  // 依次在 A、B、A 中央 dragover(真实拖动每次派发给该点最上层元素),每步记下各终端有无高亮;最后在 A 放下
  const steps = await window.evaluate(async () => {
    const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(input.files![0]!);
    input.remove();
    const zones = [...document.querySelectorAll<HTMLElement>('[data-terminal-drop-zone]')];
    const fire = (type: string, zone: HTMLElement) => {
      const r = zone.getBoundingClientRect();
      const init = { dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true };
      (document.elementFromPoint(init.clientX, init.clientY) ?? zone).dispatchEvent(new DragEvent(type, init));
    };
    const lit = () => zones.map((z) => z.querySelector('[data-terminal-drop-overlay]') !== null);
    const out: boolean[][] = [];
    for (const z of [zones[0]!, zones[1]!, zones[0]!]) {
      fire('dragover', z);
      out.push(lit());
    }
    fire('drop', zones[0]!);
    out.push(lit());
    return out;
  });
  expect(steps).toEqual([
    [true, false],
    [false, true],
    [true, false],
    [false, false],
  ]);
  expect(await window.locator('[data-terminal-drop-overlay]').count()).toBe(0);
});

// 资源管理器右键菜单(Radix 模态菜单)开着时 body pointer-events:none:修前拖到树的文件夹行,事件只落到 <html>,树收不到,
// 落到窗口级 drop —— 文件在编辑器打开、文件夹直接换掉工作区。拖入一进窗口应关闭菜单,落到文件夹行照常复制进该文件夹。
test('资源管理器右键菜单开着时从 Finder 拖到树的文件夹行 → 复制进该文件夹,不走窗口级 drop 打开外部原文件', async ({ window, workspaceRoot }) => {
  const rowOf = (p: string) => window.locator(`[role=treeitem][title="${p}"]`);
  const srcRow = rowOf(path.join(workspaceRoot, 'src'));
  const readmeRow = rowOf(path.join(workspaceRoot, 'README.md'));
  await expect(readmeRow).toBeVisible({ timeout: 10_000 });
  await readmeRow.click({ button: 'right', position: { x: 30, y: 5 } });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  expect(await window.evaluate(() => document.body.style.pointerEvents)).toBe('none');
  const [s, m] = [(await srcRow.boundingBox())!, (await menu.boundingBox())!];
  const at = { x: s.x + 30, y: s.y + s.height / 2 };
  expect(at.x < m.x || at.x > m.x + m.width || at.y < m.y || at.y > m.y + m.height).toBe(true); // 落点不在菜单上
  await finderDrop(window, srcRow, [path.join(outside, 'notes.txt')], { at });
  const copied = path.join(workspaceRoot, 'src', 'notes.txt');
  await expect.poll(() => (existsSync(copied) ? readFileSync(copied, 'utf8') : ''), { timeout: 10_000 }).toBe('NOTES FILE CONTENT\n');
  await expect(menu).toBeHidden();
  await expect(readmeRow).toBeVisible(); // 工作区没换
  // 只导入一个文件 → 打开的是复制进 src 的那份(VSCode explorer.autoOpenDroppedFile),不是窗口级 drop 打开的外部原文件
  await expect(window.locator(`[data-editor-panel-root] [role=tab][title="${copied}"]`)).toHaveCount(1);
  expect(await window.locator('[data-editor-panel-root] [role=tab][title$="notes.txt"]').count()).toBe(1);
});

// 第 140 轮:拖入关闭菜单不派发合成 Esc —— 修前合成 Esc 经 portal 冒泡到树容器 onKeyDown,查找条开着时被一起关掉。
test('资源管理器查找条开着、右键菜单开着时从 Finder 拖到文件夹行 → 菜单关闭,查找条与查找词保留', async ({ window, workspaceRoot }) => {
  const FIND_INPUT = /^(键入以搜索|键入以筛选|Type to search|Type to filter|검색할 내용 입력|필터링할 내용 입력)$/;
  const rowOf = (p: string) => window.locator(`[role=treeitem][title="${p}"]`);
  const srcRow = rowOf(path.join(workspaceRoot, 'src'));
  const readmeRow = rowOf(path.join(workspaceRoot, 'README.md'));
  await expect(readmeRow).toBeVisible({ timeout: 10_000 });
  await readmeRow.click();
  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  // 按 placeholder 找:模态菜单开着时 Radix 给菜单以外的元素加 aria-hidden,getByRole 找不到
  const input = window.getByPlaceholder(FIND_INPUT);
  await expect(input).toBeFocused({ timeout: 5_000 });
  await input.pressSequentially('read');
  await expect(readmeRow.locator('mark')).not.toHaveCount(0, { timeout: 5_000 });

  await readmeRow.click({ button: 'right', position: { x: 30, y: 5 } });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(input).toBeVisible();
  const [s, m] = [(await srcRow.boundingBox())!, (await menu.boundingBox())!];
  const at = { x: s.x + 30, y: s.y + s.height / 2 };
  expect(at.x < m.x || at.x > m.x + m.width || at.y < m.y || at.y > m.y + m.height).toBe(true); // 落点不在菜单上
  await finderDrop(window, srcRow, [path.join(outside, 'notes.txt')], { at });
  await expect(menu).toBeHidden();
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('read');
  await expect(readmeRow.locator('mark')).not.toHaveCount(0);
  // 查找条没被关掉、树没有上移:落点仍是 src 行,照常复制进去
  const copied = path.join(workspaceRoot, 'src', 'notes.txt');
  await expect.poll(() => (existsSync(copied) ? readFileSync(copied, 'utf8') : ''), { timeout: 10_000 }).toBe('NOTES FILE CONTENT\n');
});

// 第 163 轮:Finder 文件拖到编辑器组边缘不拆分(dockview 只接收资源管理器拖动)、拖到 tab 上不看落点。VSCode editorDropTarget 对桌面文件
// 同样按落点显示拆分高亮并拆分后打开;tab 栏按落点插入(multiEditorTabsControl onDrop)。
test('拖到编辑器组右边缘 → 拆出新组并在其中打开;拖到 tab 左半 → 插在它前面', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator('main .cm-content').first()).toContainText('export const a = 1;');
  const group = groups(window).first();
  const g = (await group.boundingBox())!;
  await finderDrop(window, group, [path.join(outside, 'notes.txt')], { at: { x: g.x + g.width - 8, y: g.y + g.height / 2 } });
  await expect(groups(window)).toHaveCount(2);
  const right = groups(window).nth(1);
  await expect
    .poll(() => right.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').evaluateAll((els) => els.map((el) => el.getAttribute('title')?.replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop())))
    .toEqual(['notes.txt']);
  expect(await tabNames(window)).toEqual(['a.ts']);
  const [l, r] = await Promise.all([groups(window).nth(0).boundingBox(), right.boundingBox()]);
  expect(r!.x).toBeGreaterThan(l!.x);

  const aTab = groups(window).nth(0).getByRole('tab', { name: /^a\.ts/ });
  const t = (await aTab.boundingBox())!;
  await finderDrop(window, aTab, [path.join(outside, 'other.txt')], { at: { x: t.x + 6, y: t.y + t.height / 2 } });
  await expect.poll(() => tabNames(window)).toEqual(['other.txt', 'a.ts']);
  await expect(groups(window)).toHaveCount(2);
});

// 第 164 轮:⇧ 拖到另一组的非文本区(图片预览)开到了活动组 —— dockview 遇 ⇧ 不接收,编辑器面板却仍把落点留给 dockview,
// 放下冒泡到窗口级(活动组打开)。非文本区 ⇧ = 照常在该组打开(上表)。
test('⇧ 拖到非活动组的图片预览上 → 在该组打开,不开到活动组', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect(window.locator('main .cm-content').first()).toContainText('export const a = 1;');
  const first = groups(window).first();
  const g = (await first.boundingBox())!;
  await finderDrop(window, first, [path.join(outside, 'pic.png')], { at: { x: g.x + g.width - 8, y: g.y + g.height / 2 } });
  await expect(groups(window)).toHaveCount(2);
  const second = groups(window).nth(1);
  const img = second.locator('img').first();
  await expect(img).toBeVisible({ timeout: 10_000 });
  // 第一组成为活动组
  await groups(window).nth(0).locator('.cm-content').click();
  const s = (await second.boundingBox())!;
  await finderDrop(window, img, [path.join(outside, 'notes.txt')], { shiftKey: true, at: { x: s.x + s.width / 2, y: s.y + s.height / 2 } });
  const names = (loc: Locator) =>
    loc.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab').evaluateAll((els) => els.map((el) => el.getAttribute('title')?.replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop()));
  await expect.poll(() => names(second)).toEqual(['pic.png', 'notes.txt']);
  expect(await names(groups(window).nth(0))).toEqual(['a.ts']);
  await expect(groups(window)).toHaveCount(2);
});

// 第 169 轮:批量拖入失败提示按行显示(此前 white-space: normal 把「失败 2 个：」与各项明细挤成一行),错误码不进正文(T12),
// 只在 data-code / title。
test('从 Finder 拖两个文件到文件夹行,两项都与已有文件夹同名 → 失败提示每项一行、正文不含错误码', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'src', 'notes.txt'));
  mkdirSync(path.join(workspaceRoot, 'src', 'other.txt'));
  const srcRow = window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src')}"]`);
  await expect(srcRow).toBeVisible({ timeout: 10_000 });
  await finderDrop(window, srcRow, [path.join(outside, 'notes.txt'), path.join(outside, 'other.txt')]);
  const toast = window.locator('.toast[data-level="error"]');
  await expect(toast).toHaveCount(1, { timeout: 10_000 });
  await expect(toast).toHaveAttribute('data-code', 'FS_EEXIST');
  const message = toast.locator('.toast__message');
  // innerText 按渲染结果给出换行:挤成一行时只有 1 行
  const lines = (await message.evaluate((el) => (el as HTMLElement).innerText)).split('\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]).toMatch(/^notes\.txt: /);
  expect(lines[2]).toMatch(/^other\.txt: /);
  expect(lines.join('\n')).not.toContain('FS_EEXIST');
  await expect(message).toHaveAttribute('title', /\(FS_EEXIST\)$/);
});

// 第 292 轮 B 组:资源管理器标题栏不是树列表区域,不导入到工作区根目录;按「放到其它非编辑区」在编辑器里打开。
test('拖到资源管理器标题栏 → 在编辑器里打开,不复制进工作区根目录', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  // 资源管理器标题(大写);面包屑 / 标题栏也有同 title 的 span
  const title = window.locator(`span.uppercase[title="${workspaceRoot}"]`);
  await expect(title).toBeVisible();
  await finderDrop(window, title, [path.join(outside, 'notes.txt')]);
  await expect.poll(() => tabNames(window)).toEqual(['a.ts', 'notes.txt']);
  expect(existsSync(path.join(workspaceRoot, 'notes.txt'))).toBe(false);
});

test('拖到编辑区以外(状态栏)→ 在编辑器里打开全部文件', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const statusBar = window.locator('footer[data-statusbar]');
  await expect(statusBar).toBeVisible();
  await finderDrop(window, statusBar, [path.join(outside, 'notes.txt'), path.join(outside, 'other.txt')]);
  await expect.poll(() => tabNames(window)).toEqual(['a.ts', 'notes.txt', 'other.txt']);
  await expect.poll(() => activeTabName(window)).toBe('notes.txt');
});
