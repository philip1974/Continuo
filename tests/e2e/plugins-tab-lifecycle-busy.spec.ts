// 插件页生命周期操作进行中(BDD: src/__tests__/plugins-tab-content/):卸载进行中该行按钮不可用、卸载按钮显示「卸载中…」,
// 再点卸载 / 启用不执行,结束后显示「已卸载」而不是被「插件不存在」的英文报错覆盖(VSCode ExtensionState.Uninstalling)。
// 用主进程卸载处理延迟 3 秒的桩(包住已注册的 plugins:uninstall invoke 处理,只在本测试进程内生效)。测试插件不做任何操作。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { openSettingsTab, PLUGINS_TAB } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

const ID = 'acme.contrib';
const NAME = 'Acme Contrib';

let ud = '';

test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-plb-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: ID, name: NAME, version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), 'export default class extends globalThis.co.Plugin { onload() {} }\n');
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([ID]));
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  return { app, win };
}

test('卸载进行中:按钮「卸载中…」不可用,再点卸载 / 启用不执行;结束显示「已卸载」,无未本地化报错', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  try {
    const wrapped = await app.evaluate(({ ipcMain }) => {
      const table = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const orig = table?.get('plugins:uninstall');
      if (table === undefined || orig === undefined) return false;
      table.set('plugins:uninstall', async (...args: unknown[]) => {
        await new Promise((r) => setTimeout(r, 3000));
        return orig(...args);
      });
      return true;
    });
    expect(wrapped).toBe(true);

    await openSettingsTab(win, PLUGINS_TAB);
    const section = win.locator('[data-plugins-section="user"]');
    const uninstall = section.locator(`[data-plugin-uninstall="${ID}"]`);
    const toggle = section.locator(`[data-plugin-toggle="${ID}"]`);
    await expect(toggle).toHaveText(/^(禁用|Disable|비활성)$/, { timeout: 15_000 });

    await uninstall.click();
    const dialog = win.locator('.wm-modal-content');
    await dialog.getByRole('button', { name: /^(卸载|Uninstall|제거)$/ }).click();
    await expect(dialog).toHaveCount(0);

    await expect(uninstall).toHaveText(/^(卸载中…|Uninstalling…|제거 중…)$/);
    await expect(uninstall).toHaveAttribute('aria-busy', 'true');
    await expect(uninstall).toHaveAttribute('aria-disabled', 'true');
    await expect(toggle).toHaveAttribute('aria-disabled', 'true');

    // 再点卸载:不弹确认框;点同一行(已停用、显示「启用」)的切换按钮:不执行。
    await uninstall.click({ force: true });
    await expect(dialog).toHaveCount(0);
    await toggle.click({ force: true });

    await expect(section.getByText(/^(已卸载 Acme Contrib|Uninstalled Acme Contrib|Acme Contrib 제거됨)$/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(uninstall).toHaveCount(0);
    await win.waitForTimeout(500);
    await expect(section).not.toContainText('not found');
    await expect(section.getByText(/^(已卸载 Acme Contrib|Uninstalled Acme Contrib|Acme Contrib 제거됨)$/)).toBeVisible();
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('插件目录在应用外被删后点「重载」:显示本地化的「插件目录已不存在」,无英文原文', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  try {
    await openSettingsTab(win, PLUGINS_TAB);
    const section = win.locator('[data-plugins-section="user"]');
    const toggle = section.locator(`[data-plugin-toggle="${ID}"]`);
    await expect(toggle).toHaveText(/^(禁用|Disable|비활성)$/, { timeout: 15_000 });

    rmSync(path.join(ud, 'plugins', ID), { recursive: true, force: true });
    // 目录变化经 watcher 广播;行仍保留(handleDirChanged 的 tombstone)。
    await win.waitForTimeout(5000);
    await expect(toggle).toHaveCount(1);

    await section.getByRole('button', { name: `重载 — ${NAME}` }).or(
      section.getByRole('button', { name: `Reload — ${NAME}` }),
    ).or(section.getByRole('button', { name: `다시 로드 — ${NAME}` })).click();
    await expect(section).toContainText(
      /插件目录已不存在|The plugin's folder no longer exists|플러그인 폴더가 더 이상 존재하지 않습니다/,
      { timeout: 15_000 },
    );
    await expect(section).not.toContainText('in plugins dir');
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
