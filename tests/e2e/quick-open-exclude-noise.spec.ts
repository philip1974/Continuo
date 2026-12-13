// Cmd+P 自动排除 node_modules / .git 内文件(VSCode files.exclude + search.exclude 默认);构建产物目录不硬排除,
// .gitignore 里的(dist/)由忽略文件排除,被跟踪的 build/ 照常出现(第八十四轮审计 B)。
import { expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openQuickOpen, quickOpenInput } from './helpers/palette';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

test('node_modules / .git / 被忽略的 dist 内文件不在 Cmd+P 列表;未被忽略的 build/ 在', async () => {
  test.setTimeout(30_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-qo-noise-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-qo-noise-ws-'));
  try {
    mkdirSync(path.join(ws, 'node_modules/somepkg'), { recursive: true });
    mkdirSync(path.join(ws, '.git'), { recursive: true });
    mkdirSync(path.join(ws, 'dist'), { recursive: true });
    mkdirSync(path.join(ws, 'src'), { recursive: true });
    writeFileSync(
      path.join(ws, 'node_modules/somepkg/should-not-appear.ts'),
      'noise',
    );
    writeFileSync(path.join(ws, '.git/HEAD'), 'noise');
    writeFileSync(path.join(ws, 'dist/built.js'), 'noise');
    writeFileSync(path.join(ws, 'src/visible.ts'), 'visible\n');
    writeFileSync(path.join(ws, '.gitignore'), 'dist/\n');
    mkdirSync(path.join(ws, 'build'), { recursive: true });
    writeFileSync(path.join(ws, 'build/tracked-tool.ts'), 'tool\n');
    seedExplorerJson(ud, { root: ws });

    const app = await launchContinuo(ud);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');

    await openQuickOpen(win);
    const input = quickOpenInput(win);
    await expect(input).toBeVisible({ timeout: 5_000 });
    await expect(win.locator('.wm-modal-content')).toContainText(
      'visible.ts',
      { timeout: 10_000 },
    );

    const text = (
      await win.locator('.wm-modal-content li').allTextContents()
    ).join('\n');
    expect(text).not.toContain('should-not-appear');
    expect(text).not.toContain('HEAD');
    expect(text).not.toContain('built.js');
    expect(text).toContain('tracked-tool.ts');

    await app.close();
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
