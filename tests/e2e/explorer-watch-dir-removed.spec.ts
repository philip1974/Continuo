// 已加载(展开中,或展开后折叠)的文件夹被删除 / 移走 → Explorer 静默把它从父目录摘除:不弹「无法读取 X:找不到文件」toast、
// 不经读屏 assertive 播报、不出行内错误行(VSCode explorerService DELETED 只从父节点摘除,不重新解析已删除的目录)。
// 四种来源:资源管理器内移到废纸篓、外部 mv、外部 rmdir(空文件夹)、外部 rm -rf(非空文件夹)。
// BDD: src/__tests__/explorer-watch/README.md「已加载的目录被删除 / 移走」
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { confirmExplorerTrash } from './helpers/explorer';

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
// 读取失败的文案(toast / 播报 / 错误行)与错误原因(三语)
const FAILURE =
  /无法读取|Unable to read|읽을 수 없|找不到文件|File not found|찾을 수 없|不是目录|Not a directory|디렉터리가 아닙니다/;

// 记下之后新出现的 toast 与读屏播报节点的文字(播报节点 7s 后移除、toast 会消失,只看当下会漏)
async function recordNotices(window: Page): Promise<void> {
  await window.evaluate(() => {
    const seen: string[] = [];
    (globalThis as { __removedDirNotices?: string[] }).__removedDirNotices = seen;
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLElement)) continue;
          if (n.closest('[data-live-announcer]') !== null || n.closest('.toast') !== null || n.querySelector('.toast') !== null) {
            seen.push(n.textContent ?? '');
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const notices = (window: Page): Promise<string[]> =>
  window.evaluate(() => (globalThis as { __removedDirNotices?: string[] }).__removedDirNotices ?? []);

function sh(cwd: string, script: string): void {
  execFileSync('/bin/sh', ['-c', script], { cwd });
}

type State = 'expanded' | 'collapsed';

async function loadDir(window: Page, workspaceRoot: string, rel: string, state: State): Promise<void> {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  if ((await src.getAttribute('aria-expanded')) !== 'true') await src.click();
  const dir = rowOf(window, path.join(workspaceRoot, rel));
  await expect(dir).toBeVisible({ timeout: 10_000 });
  await dir.click();
  await expect(dir).toHaveAttribute('aria-expanded', 'true');
  // 等子项读完(非空目录看到子项;空目录给 loader 时间)
  if (rel === 'src/full') await expect(rowOf(window, path.join(workspaceRoot, 'src/full/inner'))).toBeVisible({ timeout: 10_000 });
  else await window.waitForTimeout(500);
  if (state === 'collapsed') {
    await dir.click();
    await expect(dir).toHaveAttribute('aria-expanded', 'false');
  }
}

async function expectSilentlyGone(window: Page, workspaceRoot: string, rel: string): Promise<void> {
  await expect(rowOf(window, path.join(workspaceRoot, rel))).toHaveCount(0, { timeout: 10_000 });
  // 越过 watcher debounce(100ms,至多 1s)与随后的读取 / 限流 toast
  await window.waitForTimeout(1500);
  const seen = (await notices(window)).filter((s) => FAILURE.test(s));
  expect(seen).toEqual([]);
  await expect(window.locator('.toast').filter({ hasText: FAILURE })).toHaveCount(0);
  await expect(window.getByText(/无法读取此文件夹|Unable to read this folder|이 폴더를 읽을 수 없습니다/)).toHaveCount(0);
}

test.beforeEach(async ({ workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'src/full/inner'), { recursive: true });
  writeFileSync(path.join(workspaceRoot, 'src/full/inner/x.ts'), 'export {};\n');
  writeFileSync(path.join(workspaceRoot, 'src/full/y.ts'), 'export {};\n');
  mkdirSync(path.join(workspaceRoot, 'src/empty'), { recursive: true });
  mkdirSync(path.join(workspaceRoot, '.staging'), { recursive: true });
});

for (const state of ['expanded', 'collapsed'] as const) {
  test.describe(`已加载的文件夹(${state === 'expanded' ? '展开中' : '展开后折叠'})`, () => {
    test('资源管理器内移到废纸篓 → 无 toast / 播报 / 错误行', async ({ window, workspaceRoot }) => {
      await loadDir(window, workspaceRoot, 'src/full', state);
      await recordNotices(window);
      const dir = rowOf(window, path.join(workspaceRoot, 'src/full'));
      await dir.click({ button: 'right' });
      await window.getByRole('menuitem', { name: /(移到废纸篓|Move to Trash|휴지통으로 이동)/ }).click();
      await confirmExplorerTrash(window);
      await expectSilentlyGone(window, workspaceRoot, 'src/full');
    });

    test('外部 mv 移走 → 无 toast / 播报 / 错误行,显示新名字', async ({ window, workspaceRoot }) => {
      await loadDir(window, workspaceRoot, 'src/full', state);
      await recordNotices(window);
      sh(workspaceRoot, 'mv src/full src/renamed');
      await expect(rowOf(window, path.join(workspaceRoot, 'src/renamed'))).toBeVisible({ timeout: 10_000 });
      await expectSilentlyGone(window, workspaceRoot, 'src/full');
    });

    test('外部 rmdir 空文件夹 → 无 toast / 播报 / 错误行', async ({ window, workspaceRoot }) => {
      await loadDir(window, workspaceRoot, 'src/empty', state);
      await recordNotices(window);
      sh(workspaceRoot, 'rmdir src/empty');
      await expectSilentlyGone(window, workspaceRoot, 'src/empty');
    });

    test('外部 rm -rf 非空文件夹 → 无 toast / 播报 / 错误行', async ({ window, workspaceRoot }) => {
      await loadDir(window, workspaceRoot, 'src/full', state);
      await recordNotices(window);
      sh(workspaceRoot, 'rm -rf src/full');
      await expectSilentlyGone(window, workspaceRoot, 'src/full');
    });
  });
}
