// 工作区会话写盘失败不再静默:userData 只读期间打开文件 → 出现「保存工作区状态失败」提示(重启后标签会丢,用户需知道)。
// BDD: src/__tests__/session-save-failure-feedback/
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const SESSION_SAVE_FAILED = /保存工作区状态失败|Failed to save workspace state|작업 영역 상태 저장 실패/;

test('userData 只读时打开文件 → 提示保存工作区状态失败', async () => {
  test.setTimeout(60_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui325-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui325-ws-'));
  writeFileSync(path.join(ws, 'a.ts'), 'a\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await expect(win.getByRole('treeitem', { name: /^a\.ts$/ })).toBeVisible({ timeout: 15_000 });
    // 会话原子写(临时文件 + rename)需要目录可写
    chmodSync(ud, 0o555);
    await openWorkspaceFile(win, ['a.ts']);
    await expect(win.locator('.toast[data-level="error"]', { hasText: SESSION_SAVE_FAILED })).toBeVisible({ timeout: 10_000 });
  } finally {
    chmodSync(ud, 0o755);
    await closeDiscardingUnsaved(app).catch(() => undefined);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
