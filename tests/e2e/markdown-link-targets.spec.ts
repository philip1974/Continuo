// Markdown 文件链接的三类目标(编辑 / 预览 / 源码三种模式各点一次):省略扩展名 + 锚点(`../notes/note-001#second` → 补 .md 打开并定位)、
// `/` 开头相对工作区文件夹(`/notes/note-002.md`)、文件夹(`../notes/archive` → 侧栏隐藏时先显示,在资源管理器里展开父目录并选中)。
// BDD: src/__tests__/markdown-link-resolve/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_PREVIEW,
  EDITOR_MODE_SOURCE,
  editorModeButton,
  openWorkspaceFile,
} from './helpers/editor';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const isMac = process.platform === 'darwin';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const MOD = isMac ? 'Meta' : 'Control';

const DOC = '[dir](../notes/archive) · [note](../notes/note-001#second) · [root](/notes/note-002.md)\n\nbody\n';
const NOTE1 = ['# Note 1', '', ...Array.from({ length: 120 }, (_, i) => `filler ${i + 1}\n`), '## Second', '', 'second body', ''].join('\n');

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'mdlt-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'mdlt-ws-'));
  dirs.push(ud, ws);
  mkdirSync(path.join(ws, 'daily'));
  writeFileSync(path.join(ws, 'daily', 'doc.md'), DOC);
  mkdirSync(path.join(ws, 'notes', 'archive'), { recursive: true });
  writeFileSync(path.join(ws, 'notes', 'archive', 'old.md'), '# old\n');
  writeFileSync(path.join(ws, 'notes', 'note-001.md'), NOTE1);
  writeFileSync(path.join(ws, 'notes', 'note-002.md'), '# Note 2\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openWorkspaceFile(win, ['daily', 'doc.md']);
  return win;
}

const sidebar = (win: Page) => win.locator('aside[data-workbench-part="sidebar"]');
const header = (win: Page) => win.locator('header').first();

/** 编辑 / 预览:点链接(编辑模式带 Cmd/Ctrl)。 */
async function clickMilkdownLink(win: Page, text: string, withModifier: boolean): Promise<void> {
  const a = win.locator('main .milkdown a', { hasText: text });
  await expect(a).toBeVisible({ timeout: 10_000 });
  await a.click(withModifier ? { modifiers: ['ControlOrMeta'] } : {});
}

/** 源码模式:Cmd/Ctrl+click 第 1 行里 needle 所在的字符。 */
async function cmdClickSource(win: Page, needle: string): Promise<void> {
  const line = win.locator('.cm-line').first();
  await expect(line).toContainText(needle, { timeout: 10_000 });
  const box = await line.evaluate((el, text) => {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf(text);
      if (i < 0) continue;
      const r = el.ownerDocument.createRange();
      r.setStart(n, i + 1);
      r.setEnd(n, i + 2);
      const b = r.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
    return null;
  }, needle);
  expect(box).not.toBeNull();
  await win.keyboard.down(MOD);
  await win.mouse.click(box!.x, box!.y);
  await win.keyboard.up(MOD);
}

for (const mode of ['edit', 'preview', 'source'] as const) {
  test(`${mode}:文件夹链接在资源管理器中显示;省略扩展名 + 锚点补 .md 并定位;/ 开头相对工作区`, async () => {
    test.setTimeout(90_000);
    const win = await launch();
    await editorModeButton(
      win,
      mode === 'edit' ? EDITOR_MODE_EDIT : mode === 'preview' ? EDITOR_MODE_PREVIEW : EDITOR_MODE_SOURCE,
    ).click();
    const click = (text: string, sourceNeedle: string) =>
      mode === 'source' ? cmdClickSource(win, sourceNeedle) : clickMilkdownLink(win, text, mode === 'edit');
    if (mode === 'source') await expect(win.locator('.cm-content')).toContainText('[dir]', { timeout: 10_000 });

    // 文件夹:侧栏先隐藏;点击后显示、notes 展开、archive 选中,不报「不是文件」
    await win.keyboard.press('ControlOrMeta+B');
    await expect(sidebar(win)).toBeHidden();
    await click('dir', 'notes/archive');
    await expect(sidebar(win)).toBeVisible({ timeout: 10_000 });
    await expect(win.getByRole('treeitem', { name: /^archive$/ }).first()).toHaveAttribute('aria-selected', 'true', {
      timeout: 10_000,
    });
    await expect(win.locator('.toast[data-level="error"]')).toHaveCount(0);
    await expect(header(win)).toContainText('doc.md');

    // 省略扩展名 + 锚点
    await click('note', 'note-001#second');
    await expect(header(win)).toContainText('note-001.md', { timeout: 10_000 });
    if (mode === 'source') await expect(win.locator('.cm-activeLine')).toHaveText('## Second');
    else await expect(win.locator('main .milkdown h2[id="second"]')).toBeInViewport({ timeout: 10_000 });
    await win.keyboard.press(BACK);
    await expect(header(win)).toContainText('doc.md', { timeout: 10_000 });

    // `/` 开头:相对工作区文件夹(不是磁盘根,也不是文档目录 daily/)
    await click('root', '/notes/note-002');
    await expect(header(win)).toContainText('note-002.md', { timeout: 10_000 });
    await expect(win.locator('.toast[data-level="error"]')).toHaveCount(0);
  });
}
