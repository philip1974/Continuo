// .patch / .diff 着色(VSCode extensions/diff):`diff --git` / `--- a/x` / `+++ b/x` 文件头用文件头色,不是删除 / 新增色;
// `-` / `+` 行仍是删除 / 新增色。BDD: src/__tests__/code-editor-language/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const PATCH = [
  'From: A <a@example.com>',
  'Subject: [PATCH] fix',
  'diff --git a/src/x.ts b/src/x.ts',
  'index 1234567..89abcde 100644',
  '--- a/src/x.ts',
  '+++ b/src/x.ts',
  '@@ -1,2 +1,2 @@',
  ' context',
  '-old line',
  '+new line',
].join('\n');

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'diff-lang-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'diff-lang-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'change.patch'), PATCH);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^change\.patch$/);
  await expect(win.locator('.cm-content')).toContainText('+new line', { timeout: 10_000 });
  return win;
}

/** 某行(按全文匹配)里第一个带颜色的 span 的计算颜色;没有着色 → 行本身的颜色。 */
function lineColor(win: Page, text: string): Promise<string> {
  return win.evaluate((t) => {
    const line = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find((l) => l.textContent === t);
    if (!line) return 'missing';
    const span = line.querySelector('span');
    return getComputedStyle(span ?? line).color;
  }, text);
}

test('.patch:文件头用文件头色(不是删除 / 新增色),- / + 行删除 / 新增色,@@ 与邮件头为正文色', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const headerColor = await win.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.color = 'var(--md-syntax-diff-header)';
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  await expect.poll(() => lineColor(win, '--- a/src/x.ts')).toBe(headerColor);
  expect(await lineColor(win, '+++ b/src/x.ts')).toBe(headerColor);
  expect(await lineColor(win, 'diff --git a/src/x.ts b/src/x.ts')).toBe(headerColor);
  const deleted = await lineColor(win, '-old line');
  const inserted = await lineColor(win, '+new line');
  expect(new Set([headerColor, deleted, inserted]).size).toBe(3);
  // 不着色的行:行内任何片段(括号配色等除外)都不是 diff 的三种颜色
  for (const text of ['@@ -1,2 +1,2 @@', 'Subject: [PATCH] fix', 'index 1234567..89abcde 100644', ' context']) {
    const colors = await win.evaluate((t) => {
      const line = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find((l) => l.textContent === t);
      return line ? [line, ...line.querySelectorAll('span')].map((e) => getComputedStyle(e).color) : ['missing'];
    }, text);
    expect(colors, text).not.toContain('missing');
    for (const c of [headerColor, deleted, inserted]) expect(colors, text).not.toContain(c);
  }
  await win.locator('.cm-editor').screenshot({ path: test.info().outputPath('diff-language.png') });
});
