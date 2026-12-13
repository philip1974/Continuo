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
type BannerKey =
  | 'panels.editor.milkdownUnsafe.conflictBanner'
  | 'panels.editor.milkdownUnsafe.resolvedConflictBanner'
  | 'panels.editor.milkdownUnsafe.conflictModalTitle'
  | 'panels.editor.milkdownUnsafe.modalTitle'
  | 'panels.editor.milkdownUnsafe.switchAnyway'
  | 'panels.editor.milkdownUnsafe.switchToEdit'
  | 'common.ok';
const anyLocale = (key: BannerKey): RegExp =>
  new RegExp([en, zh, ko].map((l) => l[key].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'));

test('冲突 Markdown:选编辑模式只说明冲突标记(无「仍然切换」);删掉标记后选编辑即进编辑模式', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'conflict.md');
  writeFileSync(file, CONFLICT);
  await openWorkspaceFile(window, ['conflict.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const dialog = window.getByRole('dialog', { name: anyLocale('panels.editor.milkdownUnsafe.conflictModalTitle') });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const text = (await dialog.textContent()) ?? '';
  expect([en, zh, ko].some((l) => text.includes(l['panels.editor.milkdownUnsafe.conflictModalBody']))).toBe(true);
  await expect(dialog.getByRole('button', { name: anyLocale('panels.editor.milkdownUnsafe.switchAnyway') })).toHaveCount(0);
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

const docText = (window: import('@playwright/test').Page) =>
  window
    .locator('main .cm-content')
    .first()
    .evaluate((el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());
const focusIn = (window: import('@playwright/test').Page, selector: string) =>
  window.evaluate((sel) => !!document.activeElement?.closest(sel), selector);

// 第八十二轮审计 A 组:编辑模式下被迫进入源码的冲突文件,点「接受当前更改」后不再当场换成 Milkdown(焦点掉到 body、之后按键丢失、
// ⌘Z 撤销不了接受);横幅改成可切换的提示,点了才换
test('编辑模式下打开冲突 Markdown → 接受:仍在源码、焦点与继续输入正常、⌘Z 撤销接受;横幅可切换到编辑模式', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await cdp.detach();
  writeFileSync(path.join(workspaceRoot, 'plain.md'), '# Plain\n\ntext\n');
  writeFileSync(path.join(workspaceRoot, 'conflict.md'), CONFLICT);
  await openWorkspaceFile(window, ['plain.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await openWorkspaceFile(window, ['conflict.md']);
  await expect(window.getByText(anyLocale('panels.editor.milkdownUnsafe.conflictBanner'))).toBeVisible({ timeout: 10_000 });
  const lens = window.locator('.cm-merge-lens-action').first();
  await expect(lens).toBeVisible({ timeout: 10_000 });
  await window.locator('main .cm-content').getByText('Tail.', { exact: true }).click();
  await lens.click(); // 接受当前更改
  await expect.poll(() => docText(window)).toBe('# Notes\n\nours\n\nTail.\n');
  await window.waitForTimeout(800); // 此前结论变安全后的下一帧即换成 Milkdown
  await expect(window.locator(PM)).toHaveCount(0);
  await expect(window.getByText(anyLocale('panels.editor.milkdownUnsafe.resolvedConflictBanner'))).toBeVisible();
  expect(await focusIn(window, '.cm-editor')).toBe(true);
  await window.keyboard.type('Z');
  await expect.poll(() => docText(window)).toContain('Z');
  // 一步撤销输入、再一步撤销接受(冲突回来,横幅随之变回冲突说明)
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await window.keyboard.press('ControlOrMeta+KeyZ');
  await expect.poll(() => docText(window)).toBe(CONFLICT);
  await expect(window.getByText(anyLocale('panels.editor.milkdownUnsafe.conflictBanner'))).toBeVisible();
  await window.keyboard.press('ControlOrMeta+Shift+KeyZ');
  await expect.poll(() => docText(window)).toBe('# Notes\n\nours\n\nTail.\n');
  await window.getByRole('button', { name: anyLocale('panels.editor.milkdownUnsafe.switchToEdit') }).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await expect(window.locator(`${PM} h1`)).toHaveText('Notes');
  await expect.poll(() => focusIn(window, '.ProseMirror')).toBe(true);
});

// 第八十二轮审计 A 组:确认过「仍然切换」的 tab,外部写入冲突后此前仍留在 Milkdown 无提示,编辑保存改坏冲突标记
test('「仍然切换」后外部写入冲突:退回源码 + 冲突提示,磁盘内容不变', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'wiki.md');
  writeFileSync(file, '# Notes\n\nsee [[wiki]]\n\nbody\n');
  await openWorkspaceFile(window, ['wiki.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const dialog = window.getByRole('dialog', { name: anyLocale('panels.editor.milkdownUnsafe.modalTitle') });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole('button', { name: anyLocale('panels.editor.milkdownUnsafe.switchAnyway') }).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  const conflicted = '# Notes\n\nsee [[wiki]]\n\n<<<<<<< HEAD\nours line\n=======\ntheirs line\n>>>>>>> feature\n\nTail.\n';
  writeFileSync(file, conflicted);
  await expect(window.getByText(anyLocale('panels.editor.milkdownUnsafe.conflictBanner'))).toBeVisible({ timeout: 10_000 });
  await expect(window.locator(PM)).toHaveCount(0);
  await expect(window.locator('main .cm-content')).toContainText('>>>>>>> feature');
  await window.waitForTimeout(1500); // 自动保存 / 往返若改写会在这段时间里落盘
  expect(await readFile(file, 'utf8')).toBe(conflicted);
  // 冲突时选编辑:只说明原因,没有「仍然切换」
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const info = window.getByRole('dialog', { name: anyLocale('panels.editor.milkdownUnsafe.conflictModalTitle') });
  await expect(info).toBeVisible();
  await expect(info.getByRole('button', { name: anyLocale('panels.editor.milkdownUnsafe.switchAnyway') })).toHaveCount(0);
  await info.getByRole('button', { name: anyLocale('common.ok') }).click();
  await expect(window.locator(PM)).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(conflicted);
});
