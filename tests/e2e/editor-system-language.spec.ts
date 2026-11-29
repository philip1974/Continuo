// 系统语言与界面语言分开(--lang 模拟系统语言):繁体中文系统下编辑器内容区 lang=zh-TW(界面仍是简体)、日文系统下同形字按日文
// 集合;希伯来 / 阿拉伯文正文里的 RLM 保留并加框(框在真实布局里可见)。BDD: src/__tests__/editor-system-language/、
// src/__tests__/editor-unicode-highlight/
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

async function withApp(
  files: Record<string, string>,
  args: readonly string[],
  run: (win: Page, app: ElectronApplication) => Promise<void>,
): Promise<void> {
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-syslang-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-syslang-ws-'));
  let app: ElectronApplication | null = null;
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(ws, name), text);
    seedExplorerJson(ud, { root: ws });
    app = await launchContinuo(ud, { args });
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await run(win, app);
  } finally {
    if (app) await closeDiscardingUnsaved(app);
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
}

async function open(win: Page, name: string): Promise<void> {
  await win.locator('[role="treeitem"]', { hasText: name }).first().click();
}

test('繁体中文系统:界面简体(<html lang=zh-CN>),代码编辑器内容区 lang=zh-TW', async () => {
  test.setTimeout(60_000);
  await withApp({ 'note.txt': '說明：這是繁體中文。\n' }, ['--lang=zh-TW'], async (win) => {
    await open(win, 'note.txt');
    const cm = win.locator('.cm-content').first();
    await expect(cm).toContainText('這是繁體中文');
    await expect(cm).toHaveAttribute('lang', 'zh-TW');
    expect(await win.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
  });
});

test('日文系统(英文界面):片假名ノ不当同形字,西里尔字母照标', async () => {
  test.setTimeout(60_000);
  await withApp({ 'a.ts': 'const s = "aノb";\nconst pаss = 1;\n' }, ['--lang=ja'], async (win) => {
    await open(win, 'a.ts');
    const cm = win.locator('.cm-content').first();
    await expect(cm).toContainText('const s');
    await expect(cm.locator('.cm-ambiguousChar')).toHaveText(['а']);
    expect(await cm.getAttribute('lang')).toBeNull();
  });
});

test('纯文本里的 RLM 保留字符、加框(框有宽度);代码里的 RLM 显示为占位符', async () => {
  test.setTimeout(60_000);
  await withApp({ 'rtl.txt': 'שלום‏! (1)\n', 'b.ts': 'const s = "x‏1";\n' }, [], async (win) => {
    await open(win, 'rtl.txt');
    const line = win.locator('.cm-content .cm-line').first();
    await expect(line).toContainText('שלום');
    expect(await line.textContent()).toBe('שלום‏! (1)');
    const mark = line.locator('.cm-bidiMark');
    await expect(mark).toHaveCount(1);
    const box = await mark.boundingBox();
    expect(box!.width).toBeGreaterThan(0);
    expect(await line.locator('.cm-specialChar').count()).toBe(0);

    await open(win, 'b.ts');
    const code = win.locator('.cm-content').first();
    await expect(code).toContainText('const s');
    await expect(code.locator('.cm-specialChar')).toHaveCount(1);
    expect(await code.textContent()).not.toContain('‏');
  });
});

// 第七十七轮审计:Markdown 源码模式(顶层语言是包着 Markdown 的 yaml-frontmatter)曾按代码处理 —— RLM 被换成占位符、弯撇号加框。
test('Markdown 源码模式:RLM 保留字符、加框;弯撇号不当同形字(代码里照标)', async () => {
  test.setTimeout(60_000);
  const files = { 'rtl.md': '---\ntitle: x\n---\nשלום‏! it’s\n', 'c.ts': 'const s = "it’s";\n' };
  await withApp(files, ['--lang=en-US'], async (win) => {
    await open(win, 'rtl.md');
    const line = win.locator('.cm-content .cm-line', { hasText: 'שלום' }).first();
    await expect(line).toBeVisible({ timeout: 10_000 });
    expect(await line.textContent()).toBe('שלום‏! it’s');
    await expect(line.locator('.cm-bidiMark')).toHaveCount(1);
    expect(await line.locator('.cm-specialChar').count()).toBe(0);
    expect(await win.locator('.cm-content .cm-ambiguousChar').count()).toBe(0);

    await open(win, 'c.ts');
    const code = win.locator('.cm-content').first();
    await expect(code).toContainText('const s');
    await expect(code.locator('.cm-ambiguousChar')).toHaveText(['’']);
  });
});
