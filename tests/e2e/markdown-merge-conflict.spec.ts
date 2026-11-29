// 第八十一轮审计 B 组:含 Git 合并冲突标记的 Markdown 锁源码模式(Milkdown 会把冲突块渲染成标题 + setext 下划线 + 嵌套引用,
// 在编辑模式里解决冲突会悄悄改坏结构)。选编辑模式先确认、说明原因;编辑模式下打开显示冲突专用提示;删掉标记后可进编辑模式。
// 见 src/__tests__/editor-milkdown-roundtrip-safety/(merge-conflict.spec.ts)。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';

const PM = 'main .milkdown .ProseMirror';
const CONFLICT = '# Notes\n\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feature\n\nTail.\n';
const anyLocale = (key: 'panels.editor.milkdownUnsafe.conflictBanner' | 'panels.editor.milkdownUnsafe.modalTitle'): RegExp =>
  new RegExp([en, zh, ko].map((l) => l[key].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'));

test('冲突 Markdown:选编辑模式先确认并说明冲突标记;删掉标记后直接进编辑模式', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'conflict.md');
  writeFileSync(file, CONFLICT);
  await openWorkspaceFile(window, ['conflict.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const dialog = window.getByRole('dialog', { name: anyLocale('panels.editor.milkdownUnsafe.modalTitle') });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const text = (await dialog.textContent()) ?? '';
  expect([en, zh, ko].some((l) => text.includes(l['panels.editor.milkdownUnsafe.conflictModalBody']))).toBe(true);
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(window.locator(PM)).toHaveCount(0);

  // 在源码模式里解决冲突:删掉三行标记与对方的内容,保存
  const cm = window.locator('main .cm-content');
  await expect(cm).toContainText('<<<<<<< HEAD');
  for (const line of ['<<<<<<< HEAD', '=======', 'theirs', '>>>>>>> feature']) {
    await cm.getByText(line, { exact: true }).click();
    await window.keyboard.press('End');
    await window.keyboard.press('Shift+Home');
    await window.keyboard.press('Backspace');
    await window.keyboard.press('Backspace');
  }
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(file, 'utf8')).toBe('# Notes\n\nours\n\nTail.\n');

  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect(window.locator(`${PM} h1`)).toHaveText('Notes');
});

test('编辑模式下打开冲突 Markdown:停在源码模式并显示冲突专用提示,文件不被改写', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'plain.md'), '# Plain\n\ntext\n');
  const file = path.join(workspaceRoot, 'conflict.md');
  const diff3 = '<<<<<<< HEAD\r\nours\r\n||||||| base\r\nbase\r\n=======\r\ntheirs\r\n>>>>>>> feature';
  writeFileSync(file, diff3);
  await openWorkspaceFile(window, ['plain.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await openWorkspaceFile(window, ['conflict.md']);
  await expect(window.getByText(anyLocale('panels.editor.milkdownUnsafe.conflictBanner'))).toBeVisible({ timeout: 10_000 });
  await expect(window.locator(PM)).toHaveCount(0);
  await expect(window.locator('main .cm-content')).toContainText('||||||| base');
  await window.waitForTimeout(1500); // 自动保存 / 往返若改写会在这段时间里落盘
  expect(await readFile(file, 'utf8')).toBe(diff3);
});
