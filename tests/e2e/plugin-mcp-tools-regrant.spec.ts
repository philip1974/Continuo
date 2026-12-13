// 撤销 mcp-tools 后再补授(BDD: src/__tests__/plugin-capability-revoke/、plugins-tab-content/):撤销即注销插件的 MCP 工具,
// 补授后工具不会自己回来(只在 onload 注册)→ 插件行提示点「重载」恢复;点「重载」后工具重新出现在 tools/list、提示消失。
// 测试插件 onload 注册一个工具;MCP 客户端只连本测试启动实例的 <userData>/mcp.sock,只做 tools/list(不调用工具)。
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { McpClient } from './helpers/mcp-client';
import { openSettingsTab, PLUGINS_TAB } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';
import { PERMISSION_GRANT_ARM_WAIT_MS, permissionGrantSelectedText } from './helpers/permission-prompt';

const ID = 'acme.mcp-regrant';
const NAME = 'Acme MCP Regrant';
const TOOL = 'acme_regrant_echo';
const SAVE = /^(保存|Save|저장)$/;
const MCP_LABEL = /^(注册 MCP 工具|Register MCP tools|MCP 도구 등록)$/;
const REVOKED = /(所需权限已被拒绝：注册 MCP 工具|Required permissions denied: Register MCP tools|필요한 권한이 거부됨: MCP 도구 등록)/;
const RELOAD_HINT = /(点「重载」恢复插件的 MCP 工具|click Reload to restore the plugin’s MCP tools|‘다시 로드’를 눌러 플러그인의 MCP 도구를 복원하세요)/;

const MAIN_JS = `export default class extends globalThis.co.Plugin {
  async onload() {
    await this.registerMcpTool({
      name: ${JSON.stringify(TOOL)},
      description: 'echo',
      jsonSchema: { type: 'object' },
      inputSchema: { safeParse: (v) => ({ success: true, data: v }) },
      run: (input) => input,
    });
  }
}
`;

let ud = '';
let mcp: McpClient | null = null;

test.beforeEach(() => {
  ud = mkdtempSync(path.join(process.env.CONTINUO_E2E_TMPDIR ?? tmpdir(), 'continuo-mrg-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: ID, name: NAME, version: '1.0.0', permissions: ['mcp-tools'] }));
  writeFileSync(path.join(dir, 'main.js'), MAIN_JS);
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([ID]));
});
test.afterEach(() => {
  mcp?.close();
  mcp = null;
  rmSync(ud, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  return { app, win };
}

function permRow(modal: ReturnType<Page['locator']>, label: RegExp) {
  return modal.locator('label').filter({ has: modal.page().getByText(label) });
}

test('撤销 mcp-tools 再补授:行提示重载;点「重载」后插件 MCP 工具恢复', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launch();
  try {
    const prompt = win.locator('.wm-modal-content');
    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await win.waitForTimeout(PERMISSION_GRANT_ARM_WAIT_MS);
    await prompt.getByRole('button', { name: permissionGrantSelectedText(1) }).click();
    await expect(prompt).toHaveCount(0);

    mcp = new McpClient(path.join(ud, 'mcp.sock'));
    await mcp.init();
    const client = mcp;
    const hasTool = () => client.listToolNames().then((names) => names.includes(TOOL));
    await expect.poll(hasTool, { timeout: 15_000 }).toBe(true);

    await openSettingsTab(win, PLUGINS_TAB);
    const section = win.locator('[data-plugins-section="user"]');
    const warning = section.locator('[data-plugin-warning]');
    await expect(section.locator(`[data-plugin-toggle="${ID}"]`)).toHaveText(/^(禁用|Disable|비활성)$/, { timeout: 15_000 });
    await expect(warning).toHaveCount(0);

    const editor = win.locator('.wm-modal-content');
    const rowButton = (text: RegExp) => section.getByRole('button', { name: new RegExp(`— ${NAME}$`) }).filter({ hasText: text });
    const permissionsBtn = rowButton(/^(权限|Permissions|권한)$/);

    // 撤销 → 工具注销。
    await permissionsBtn.click();
    await expect(editor).toBeVisible();
    await permRow(editor, MCP_LABEL).click();
    await editor.getByRole('button', { name: SAVE }).click();
    await expect(editor).toHaveCount(0);
    await expect(warning).toHaveText(REVOKED);
    await expect.poll(hasTool).toBe(false);

    // 补授 → 工具不会自己回来;行提示重载(不显示成一切正常)。
    await permissionsBtn.click();
    await expect(editor).toBeVisible();
    await permRow(editor, MCP_LABEL).click();
    await editor.getByRole('button', { name: SAVE }).click();
    await expect(editor).toHaveCount(0);
    await expect(warning).toHaveText(RELOAD_HINT);
    expect(await hasTool()).toBe(false);

    // 点「重载」→ 工具恢复、提示消失。
    await rowButton(/^(重载|Reload|다시 로드)$/).click();
    await expect.poll(hasTool, { timeout: 15_000 }).toBe(true);
    await expect(warning).toHaveCount(0);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
