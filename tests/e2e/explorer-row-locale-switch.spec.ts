// 切换界面语言后,已显示的资源管理器文件行(memo 行,props 不随语言变)的 git 状态 / 符号链接悬浮提示与读屏文字随之更新
//(第 221 轮 B 组 1;BDD: src/__tests__/explorer-git-decorations/)。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 同设置页改「语言」(general.language → main 持久化并广播 locale 变化)。 */
const setLocale = (win: Page, locale: string) =>
  win.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.language', v), locale);

const row = (win: Page, name: RegExp) => win.locator('[role=treeitem]').filter({ hasText: name });

test('ko → en:文件行 git 状态 / 符号链接的悬浮提示与读屏文字变为英文', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui728-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui728-ws-'));
  dirs.push(ud, ws);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', '-c', 'commit.gpgsign=false', ...args], {
      cwd: ws,
      stdio: 'ignore',
    });
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
  symlinkSync('a.ts', path.join(ws, 'link.ts'));
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 2;\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);

  await setLocale(win, 'ko');
  const a = row(win, /^a\.ts/);
  const link = row(win, /^link\.ts/);
  await expect(a).toHaveAttribute('title', `${path.join(ws, 'a.ts')} · 수정됨`, { timeout: 15_000 });
  await expect(link).toHaveAttribute('title', new RegExp(' · 심볼릭 링크$'));

  await setLocale(win, 'en');
  await expect(a).toHaveAttribute('title', `${path.join(ws, 'a.ts')} · Modified`, { timeout: 10_000 });
  await expect(a).toContainText('a.ts, Modified');
  await expect(a).not.toContainText('수정됨');
  await expect(link).toHaveAttribute('title', new RegExp(' · Symbolic link$'));
  await expect(link).toContainText('Symbolic link');
});
