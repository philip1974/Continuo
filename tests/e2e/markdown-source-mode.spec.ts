// Markdown 文件 → SegmentedControl 切到 Source mode → CodeMirror 显示 raw markdown
// (而非 milkdown 渲染).
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_PREVIEW,
  EDITOR_MODE_SOURCE,
  editorModeButton,
  openWorkspaceFile,
} from './helpers/editor';

type CmEl = { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } };

test('打开 README.md → 切 Preview → 再切 Source → CodeMirror 出现 + 含 raw markdown', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);

  // 默认 mode='source':先切到 Preview(CodeMirror 消失),再切回 Source,验证 CodeEditor 重新接管.
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator('.cm-content')).toHaveCount(0, { timeout: 10_000 });
  const sourceBtn = editorModeButton(window, EDITOR_MODE_SOURCE);
  await sourceBtn.click();

  // CodeMirror 出现 + 显示 markdown 原文(包括 # 字符)
  await expect(window.locator('.cm-content')).toBeVisible({
    timeout: 10_000,
  });
  await expect(window.locator('.cm-content')).toContainText('Test Workspace');
});

// 第 349 轮 A1b:脚注定义续行里的列表项行尾回车不续写 `- `(lang-markdown 续写补不出脚注的 4 列缩进,此前续出第 0 列、跳出脚注),
// 普通回车沿用 4 列缩进。BDD: src/__tests__/markdown-source-continue-markup/
test('源码模式:脚注定义里的列表项行尾回车 → 新行保持 4 列缩进,不续写到第 0 列', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'README.md'), '# A\n\nText[^1].\n\n[^1]: Note:\n\n    - first\n\nEnd\n');
  await openWorkspaceFile(window, ['README.md']);
  const content = window.locator('main .cm-content');
  await expect(content).toBeVisible({ timeout: 10_000 });
  await window.locator('main .cm-line', { hasText: /^ {4}- first$/ }).click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('second');
  await expect
    .poll(() => content.evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.doc.toString()))
    .toBe('# A\n\nText[^1].\n\n[^1]: Note:\n\n    - first\n    second\n\nEnd\n');
});
