// Markdown 切 Preview mode → 渲染 readonly milkdown(没 .cm-content,有 prose 内容).
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';

test('预览获焦也不画 Crepe 虚拟光标;编辑模式照常画', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const heading = window.locator('main .ProseMirror h1', { hasText: 'Test Workspace' });
  await heading.click();
  const pm = window.locator('main .ProseMirror');
  const cursor = window.locator('main .ProseMirror .prosemirror-virtual-cursor');
  await expect(pm).toHaveClass(/ProseMirror-focused/);
  await expect(cursor).toBeVisible();

  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(pm).toHaveAttribute('contenteditable', 'false');
  // 单击预览正文获焦(ProseMirror-focused 给虚拟光标上色);光标元素仍在 DOM 里(空选区),但不显示
  await heading.click();
  await expect(pm).toHaveClass(/ProseMirror-focused/);
  await expect(cursor).toHaveCount(1);
  await expect(cursor).toBeHidden();
});

test('打开 README.md → 切 Preview → milkdown readonly + 不显 CodeMirror', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);

  const previewBtn = editorModeButton(window, EDITOR_MODE_PREVIEW);
  await previewBtn.click();

  // 先确认 Preview 已渲染(只读 Milkdown 把 '# Test Workspace' 渲染为 h1;Source 模式的 CodeMirror 行不是 h1)
  await expect(window.locator('main h1', { hasText: 'Test Workspace' })).toBeVisible({ timeout: 10_000 });
  // CodeMirror 不显(.cm-content 没在 main 内)
  await expect(window.locator('main .cm-content')).toHaveCount(0, {
    timeout: 5_000,
  });
  // milkdown readonly 渲染:milkdown class .milkdown 或 ProseMirror class
  // 简化:验证标题文字渲染为 h1-h6 之类
  // README.md 内容 '# Test Workspace' → 渲染为 h1 'Test Workspace'
  await expect(window.locator('main')).toContainText('Test Workspace');
});
