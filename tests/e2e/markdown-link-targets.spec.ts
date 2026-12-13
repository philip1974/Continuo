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

const DOC =
  '[dir](../notes/archive) · [note](../notes/note-001#second) · [root](/notes/note-002.md)\n\nbody [js](javascript:alert(1)) [file](file:///etc/hosts)\n';
const TASK_DOC = '- [ ] see [tasklink](../notes/note-002.md) now\n\nplain [paralink](../notes/note-002.md) end\n';
const QUERY_DOC = '[qlink](./third.md?plain=1)\n\n![q](./q.png?v=1)\n';
/** 1×1 PNG。 */
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const NOTE1 =['# Note 1', '', ...Array.from({ length: 120 }, (_, i) => `filler ${i + 1}\n`), '## Second', '', 'second body', ''].join('\n');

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
  writeFileSync(path.join(ws, 'daily', 'task.md'), TASK_DOC);
  writeFileSync(path.join(ws, 'daily', 'query.md'), QUERY_DOC);
  writeFileSync(path.join(ws, 'daily', 'third.md'), '# Third\n');
  writeFileSync(path.join(ws, 'daily', 'q.png'), Buffer.from(PNG_1X1, 'base64'));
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
    // 不带片段的链接打开后焦点在新编辑器里(VSCode openDocumentLink;回归:焦点掉到 body)。BDD: src/__tests__/editor-focus-on-open/
    await expect
      .poll(() =>
        win.evaluate(() => {
          const a = document.activeElement as HTMLElement | null;
          return a?.matches('main .ProseMirror, main .cm-content') ? a.innerText.slice(0, 12) : `<${a?.tagName ?? 'null'}>`;
        }),
      )
      .toContain('Note 2');
  });
}

// 第 296 轮 B 组:链接 / 图片地址的 `?查询串` 不属于路径(VSCode resolveInternalDocumentLink 丢弃 query;预览图片按路径读)。
// 此前 third.md?plain=1 报「找不到文件」、q.png?v=1 显示 alt 占位。BDD: src/__tests__/markdown-link-resolve/
test('preview:链接 ./third.md?plain=1 打开 third.md;图片 ./q.png?v=1 显示', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await openWorkspaceFile(win, ['daily', 'query.md']);
  await editorModeButton(win, EDITOR_MODE_PREVIEW).click();
  const img = win.locator('main .milkdown .co-md-image img[alt="q"]');
  await expect(img).toHaveAttribute('src', /^data:image\/png;base64,/, { timeout: 10_000 });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
  await clickMilkdownLink(win, 'qlink', false);
  await expect(header(win)).toContainText('third.md', { timeout: 10_000 });
  await expect(win.locator('.toast[data-level="error"]')).toHaveCount(0);
});

// 第 233 轮 B 组:编辑模式任务项里的链接上 ⌘Enter 只切换勾选(编辑器键位已处理),不再同时打开链接;普通段落里的链接 ⌘Enter 照常打开。
// BDD: src/__tests__/markdown-link-keyboard/
test('edit:任务项链接内 ⌘Enter 只切换勾选、不打开链接;段落链接内 ⌘Enter 打开', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await openWorkspaceFile(win, ['daily', 'task.md']);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const box = win.locator('main .milkdown li .label-wrapper[role="checkbox"]');
  await expect(box).toHaveAttribute('aria-checked', 'false', { timeout: 10_000 });
  // 不带修饰键点链接文字:编辑模式只放光标(不打开)
  await clickMilkdownLink(win, 'tasklink', false);
  await win.keyboard.press('ControlOrMeta+Enter');
  await expect(box).toHaveAttribute('aria-checked', 'true');
  await win.waitForTimeout(500);
  await expect(header(win)).toContainText('task.md');
  await expect(header(win)).not.toContainText('note-002.md');

  await clickMilkdownLink(win, 'paralink', false);
  await win.keyboard.press('ControlOrMeta+Enter');
  await expect(header(win)).toContainText('note-002.md', { timeout: 10_000 });
});

// 编辑 / 预览模式点 javascript: / file: 链接:DOM href 被清空,仍给出与源码模式相同的「出于安全原因未打开」提示;不导航、不外部打开。
// BDD: src/__tests__/editor-external-link-feedback/
const BLOCKED_TOAST = /(出于安全原因未打开此链接|this link was not opened|링크를 열지 않았습니다)/;
for (const mode of ['edit', 'preview'] as const) {
  test(`${mode}:点 javascript: / file: 链接提示已阻止,不导航`, async () => {
    test.setTimeout(90_000);
    const win = await launch();
    const app = apps.at(-1)!;
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = (async (u: string) => {
        g.__opened.push(String(u));
      }) as typeof shell.openExternal;
    });
    await editorModeButton(win, mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW).click();
    const url = win.url();
    for (const [text, scheme] of [['js', 'javascript'], ['file', 'file']] as const) {
      const a = win.locator('main .milkdown a', { hasText: new RegExp(`^${text}$`) });
      await expect(a).toBeVisible({ timeout: 10_000 });
      await expect(a).toHaveAttribute('href', '');
      await a.click(mode === 'edit' ? { modifiers: ['ControlOrMeta'] } : {});
      await expect(win.locator('.toast', { hasText: BLOCKED_TOAST }).filter({ hasText: scheme })).toBeVisible({ timeout: 10_000 });
    }
    expect(win.url()).toBe(url);
    expect(await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)).toEqual([]);
    await expect(header(win)).toContainText('doc.md');
  });
}
