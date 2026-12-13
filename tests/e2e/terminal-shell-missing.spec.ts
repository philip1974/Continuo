// $SHELL 指向不存在的文件:新建终端报「无法新建终端:shell 可执行文件「X」的路径不存在」,不开只显示「退出代码:1」的终端。
// 只在本测试启动的应用进程环境里设 SHELL。BDD: src/__tests__/terminal-shell-missing/
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';
import { waitForTestHooks } from './helpers/app-ready';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { TERMINAL_PANEL_TAB } from './helpers/editor';
import { REPO_ROOT, launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

// 在 shell 白名单(标准前缀 + 名字)内、本机不存在的路径
const MISSING_SHELL = '/usr/local/bin/fish';

/** 所用 @continuo-terminal/server-node 是否已有 spawn 前的 shell 校验(ContinuoTerminal fix/shell-path-missing 合入前没有)。 */
function serverNodeValidatesShell(): boolean {
  const entry = createRequire(path.join(REPO_ROOT, 'package.json')).resolve('@continuo-terminal/server-node');
  return readFileSync(path.join(path.dirname(entry), 'session-manager.ts'), 'utf8').includes('SHELL_NOT_FOUND');
}

test('$SHELL 不存在:新建终端报出 shell 路径不存在的原因,不留终端', async () => {
  test.skip(process.platform === 'win32', 'Windows 默认 shell 不取 $SHELL');
  test.skip(existsSync(MISSING_SHELL), `${MISSING_SHELL} 在本机存在`);
  test.skip(!serverNodeValidatesShell(), 'ContinuoTerminal 尚未合入 shell 可执行文件校验');

  const ud = mkdtempSync(path.join(tmpdir(), 'shell-missing-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'shell-missing-ws-'));
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud, { env: { SHELL: MISSING_SHELL } });
  try {
    const window = await app.firstWindow();
    await waitForTestHooks(window);
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);

    const reasons = [en, zh, ko].map((c) =>
      c['errors.terminal.create_failed'].replace('{reason}', c['errors.terminal.shell_not_found'].replace('{path}', MISSING_SHELL)),
    );
    const toast = window.locator('.toast[data-level="error"]');
    await expect(toast).toHaveCount(1, { timeout: 15_000 });
    const text = (await toast.textContent()) ?? '';
    expect(reasons.some((r) => text.includes(r)), text).toBe(true);
    await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(0);
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
