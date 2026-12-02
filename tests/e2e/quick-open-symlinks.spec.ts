// ⌘P 跟随符号链接(VSCode Quick Open 走 ripgrep,search.followSymlinks 默认开 = --follow;与「在文件中查找」一致):
// 链接目录下钻、其下文件按链接路径列出;链接目录本身不列成文件;悬空链接不列;链接到文件的照常列为文件。
// BDD: src/__tests__/quick-open/(walk-files.spec.ts「跟随符号链接」)
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openQuickOpen, quickOpenInput } from './helpers/palette';

test('Quick Open:链接目录里的文件可搜到(链接路径),链接目录 / 悬空链接不列成文件,链接文件照常列', async ({
  window,
  workspaceRoot,
}) => {
  const outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-qo-link-'));
  try {
    writeFileSync(path.join(outside, 'linked-zeta.ts'), 'export const z = 1;\n');
    symlinkSync(outside, path.join(workspaceRoot, 'linkdir'));
    symlinkSync(path.join(workspaceRoot, 'missing-target'), path.join(workspaceRoot, 'dangling.ts'));
    symlinkSync(path.join(workspaceRoot, 'src', 'a.ts'), path.join(workspaceRoot, 'alias.ts'));

    await openQuickOpen(window);
    const input = quickOpenInput(window);
    await expect(window.locator('.wm-modal-content')).toContainText('README.md', { timeout: 10_000 });
    const names = await window.locator('.wm-modal-content li span.font-medium').allTextContents();
    expect(names).toContain('alias.ts');
    expect(names).toContain('linked-zeta.ts');
    expect(names).not.toContain('linkdir');
    expect(names).not.toContain('dangling.ts');

    await input.fill('linked-zeta.ts');
    await expect(window.locator('.wm-modal-content li').first()).toHaveAttribute('title', 'linkdir/linked-zeta.ts');
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

// 第 142 轮:经链接到达的文件超过候选上限(QUICK_OPEN_MAX_FILES)时,工作区自己的文件不被挤掉。
// 链接扇出:外部 l0 … l9 各 50 个文件,lk 下 x、y 两个链接都指向 l(k+1) → 经链接可达约 10 万个文件路径(磁盘上只有 500 个)。
// 工作区根的链接 aaa → l0(APFS 读目录次序里 aaa 在 src 前;修复前先下钻 aaa 吃光名额,src/ 下的文件进不了候选)。
test('Quick Open:链接目录可达文件超过候选上限时,工作区自身的文件仍可搜到', async ({ window, workspaceRoot }) => {
  test.setTimeout(120_000);
  const outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-qo-fan-'));
  try {
    const levels = 10;
    for (let k = 0; k < levels; k += 1) {
      const dir = path.join(outside, `l${k}`);
      mkdirSync(dir);
      for (let i = 0; i < 50; i += 1) writeFileSync(path.join(dir, `fan${String(i).padStart(2, '0')}.txt`), '');
    }
    for (let k = 0; k + 1 < levels; k += 1) {
      symlinkSync(path.join(outside, `l${k + 1}`), path.join(outside, `l${k}`, 'x'));
      symlinkSync(path.join(outside, `l${k + 1}`), path.join(outside, `l${k}`, 'y'));
    }
    symlinkSync(path.join(outside, 'l0'), path.join(workspaceRoot, 'aaa'));
    writeFileSync(path.join(workspaceRoot, 'src', 'qo-real-needle.ts'), 'export const n = 1;\n');

    await openQuickOpen(window);
    await expect(window.locator('.wm-modal-content')).toContainText(/50[,.]?000/, { timeout: 60_000 }); // 已截断(上限提示)
    await quickOpenInput(window).fill('qo-real-needle');
    await expect(window.locator('.wm-modal-content li').first()).toHaveAttribute('title', 'src/qo-real-needle.ts');
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
