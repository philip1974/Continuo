// 权限编辑器改授权后,插件行的授权说明随保存更新(BDD: src/__tests__/plugin-permissions/、plugins-tab-content/):
// 声明 clipboard + network 的插件首次授权只授剪贴板 →「部分授权」;编辑器补授网络 → 警告消失;再全部撤销 → 改为
// 「所需权限已被拒绝」(撤销即时生效、插件仍在运行),不再说「已授 剪贴板」。测试插件不做任何操作。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { openSettingsTab, PLUGINS_TAB } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';
import {
  PERMISSION_GRANT_ARM_WAIT_MS,
  PERMISSION_LABEL_NETWORK,
  PERMISSION_LABEL_CLIPBOARD,
  permissionGrantSelectedText,
} from './helpers/permission-prompt';

const ID = 'acme.perm-warn';
const NAME = 'Acme Perm Warn';
const SAVE = /^(保存|Save|저장)$/;
const PARTIAL = /(部分授权：已授 剪贴板；未授 网络访问|Partial grant — granted: Clipboard; not granted: Network access|부분 승인 — 허용: 클립보드; 미허용: 네트워크 액세스)/;
const ALL_REVOKED = /(所需权限已被拒绝：剪贴板和网络访问|Required permissions denied: Clipboard and Network access|필요한 권한이 거부됨: 클립보드 및 네트워크 액세스)/;

let ud = '';

test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-ppw-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ id: ID, name: NAME, version: '1.0.0', permissions: ['clipboard', 'network'] }),
  );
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

/** 权限勾选行:点标题文字切换(同 PermissionOptionRow 的指针点击)。 */
function permRow(modal: ReturnType<Page['locator']>, label: RegExp) {
  return modal.locator('label').filter({ has: modal.page().getByText(label) });
}

test('权限编辑器保存后插件行的「部分授权」警告随当前授权更新', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  try {
    // 启动激活弹出首次授权:只授剪贴板。
    const prompt = win.locator('.wm-modal-content');
    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await permRow(prompt, PERMISSION_LABEL_NETWORK).click();
    await win.waitForTimeout(PERMISSION_GRANT_ARM_WAIT_MS);
    await prompt.getByRole('button', { name: permissionGrantSelectedText(1) }).click();
    await expect(prompt).toHaveCount(0);

    await openSettingsTab(win, PLUGINS_TAB);
    const section = win.locator('[data-plugins-section="user"]');
    const toggle = section.locator(`[data-plugin-toggle="${ID}"]`);
    await expect(toggle).toHaveText(/^(禁用|Disable|비활성)$/, { timeout: 15_000 });
    const warning = section.locator('[data-plugin-warning]');
    await expect(warning).toHaveText(PARTIAL);

    const editor = win.locator('.wm-modal-content');
    const permissionsBtn = section.getByRole('button', { name: new RegExp(`— ${NAME}$`) }).filter({ hasText: /^(权限|Permissions|권한)$/ });

    // 补授网络 → 警告消失。
    await permissionsBtn.click();
    await expect(editor).toBeVisible();
    await expect(permRow(editor, PERMISSION_LABEL_NETWORK).locator('input')).not.toBeChecked();
    await permRow(editor, PERMISSION_LABEL_NETWORK).click();
    await editor.getByRole('button', { name: SAVE }).click();
    await expect(editor).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await expect(toggle).toHaveText(/^(禁用|Disable|비활성)$/);

    // 全部撤销 → 不再说「已授 剪贴板」;插件仍在运行(撤销即时生效,不停用)。
    await permissionsBtn.click();
    await expect(editor).toBeVisible();
    await expect(permRow(editor, PERMISSION_LABEL_CLIPBOARD).locator('input')).toBeChecked();
    await permRow(editor, PERMISSION_LABEL_CLIPBOARD).click();
    await permRow(editor, PERMISSION_LABEL_NETWORK).click();
    await editor.getByRole('button', { name: SAVE }).click();
    await expect(editor).toHaveCount(0);
    await expect(warning).toHaveText(ALL_REVOKED);
    await expect(toggle).toHaveText(/^(禁用|Disable|비활성)$/);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
