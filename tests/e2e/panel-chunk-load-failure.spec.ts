// 内置面板 chunk 加载失败只让该面板报错(不再整个窗口白屏),放回 chunk 后点「重试」就地恢复。
// BDD: src/__tests__/dock-panel-error-boundary/
import { readdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { REPO_ROOT } from './helpers/launch';
import { SETTINGS } from './helpers/settings';
import { TERMINAL_INPUT } from './helpers/editor';

const ASSETS = path.join(REPO_ROOT, 'out', 'renderer', 'assets');

test('删掉终端 chunk 后新建终端:只有该面板报错、其余界面可用;放回后点「重试」恢复', async ({ window }) => {
  await waitForTestHooks(window);
  const chunk = readdirSync(ASSETS).find((f) => /^TerminalPanelView-.*\.js$/.test(f));
  expect(chunk).toBeDefined();
  const file = path.join(ASSETS, chunk!);
  renameSync(file, `${file}.off`);
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    renameSync(`${file}.off`, file);
  };
  try {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    // alert 只含失败原因(精确匹配,「重试」按钮文字不读进警报);按钮在 alert 区外、同一面板内。
    const alert = window.getByRole('alert').filter({ hasText: /^(此面板加载失败。|This panel failed to load\.|이 패널을 불러오지 못했습니다\.)$/ });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    // 窗口其余部分照常:状态栏 / 设置按钮仍在
    await expect(window.locator('footer[data-statusbar]')).toBeVisible();
    await expect(window.getByRole('button', { name: SETTINGS })).toBeVisible();

    restore();
    await window
      .locator('.dv-content-container')
      .filter({ has: alert })
      .getByRole('button', { name: /^(重试|Retry|다시 시도)$/ })
      .click();
    await expect(alert).toHaveCount(0, { timeout: 15_000 });
    await expect(window.getByRole('textbox', { name: TERMINAL_INPUT }).first()).toBeAttached({ timeout: 15_000 });
  } finally {
    restore();
  }
});
