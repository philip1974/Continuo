// ⌘P 跟随符号链接(VSCode Quick Open 走 ripgrep,search.followSymlinks 默认开 = --follow;与「在文件中查找」一致):
// 链接目录下钻、其下文件按链接路径列出;链接目录本身不列成文件;悬空链接不列;链接到文件的照常列为文件。
// BDD: src/__tests__/quick-open/(walk-files.spec.ts「跟随符号链接」)
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
