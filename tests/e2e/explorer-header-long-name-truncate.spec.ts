// 长 workspace 名 → ExplorerHeader 标题真的被截断并显示省略号(断言渲染效果,不断言工具类名)。
import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { explorerSidebar } from './helpers/explorer';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

test('长 workspace 名 → ExplorerHeader 标题截断并显示省略号', async () => {
  test.setTimeout(30_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-long-'));
  // 超长名:80+ 字符
  const longName = 'this-is-a-very-very-very-long-workspace-folder-name-for-truncate-testing';
  const ws = mkdtempSync(path.join(tmpdir(), `continuo-${longName}-`));
  try {
    writeFileSync(path.join(ws, 'README.md'), '# x\n');
    seedExplorerJson(ud, { root: ws });

    const app = await launchContinuo(ud);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');

    // ExplorerHeader 标题:title=root(完整路径),文本为 basename
    const titleSpan = explorerSidebar(win).getByTitle(ws, { exact: true });
    await expect(titleSpan).toBeVisible({ timeout: 10_000 });
    await expect(titleSpan).toHaveText(path.basename(ws));
    // 内容溢出被裁掉(不换行、不撑宽标题栏),且末尾显示省略号
    await expect
      .poll(() =>
        titleSpan.evaluate((el) => {
          const s = getComputedStyle(el);
          const lh = parseFloat(s.lineHeight); // 'normal' → NaN
          const lineHeight = Number.isFinite(lh) ? lh : parseFloat(s.fontSize) * 1.2;
          return {
            overflowing: el.scrollWidth > el.clientWidth,
            singleLine: el.getBoundingClientRect().height < 2 * lineHeight,
            clipped: s.overflowX === 'hidden',
            ellipsis: s.textOverflow === 'ellipsis',
          };
        }),
      )
      .toEqual({ overflowing: true, singleLine: true, clipped: true, ellipsis: true });

    await app.close();
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
