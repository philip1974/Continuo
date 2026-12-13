// 复制有未保存修改的文件 / 文件夹:副本 tab 带上未保存内容并标脏,源仍脏(第 230 轮 B 组;VSCode textFileEditorModelManager COPY
// 以源脏模型快照建目标模型)。BDD: src/__tests__/explorer-batch-transfer/ 规则 12a。资源管理器复制走应用内剪贴板。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { expandTreeItem } from './helpers/explorer';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const COPY_KEY = process.platform === 'darwin' ? 'Alt' : 'Control';
const DISK = 'export const a = 1;\n';
const rowOf = (w: Page, p: string) => w.locator(`[role=treeitem][title="${p}"]`);
const tabOf = (w: Page, p: string) => w.locator(`[role=tablist] [role=tab][title="${p}"]`);

/** 常驻打开 src/a.ts,在末尾输入 ` // UNSAVED` 不保存。 */
async function editA(w: Page, a: string): Promise<void> {
  await expandTreeItem(w, /^src$/);
  await expect(rowOf(w, a)).toBeVisible({ timeout: 10_000 });
  await rowOf(w, a).dblclick();
  const cm = w.locator('.cm-content').first();
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await cm.click();
  await w.keyboard.press('ControlOrMeta+End');
  await w.keyboard.type(' // UNSAVED');
  await expect(tabOf(w, a)).toHaveAttribute('data-dirty', 'true', { timeout: 5_000 });
}

async function expectCopyDirty(w: Page, a: string, copy: string): Promise<void> {
  await expect(tabOf(w, copy)).toHaveAttribute('data-dirty', 'true', { timeout: 10_000 });
  expect(await readFile(copy, 'utf8')).toBe(DISK);
  await tabOf(w, copy).click();
  await expect(w.locator('.cm-content').first()).toContainText('// UNSAVED');
  // 源仍脏、内容不变
  await expect(tabOf(w, a)).toHaveAttribute('data-dirty', 'true');
  expect(await readFile(a, 'utf8')).toBe(DISK);
}

test('⌘C ⌘V 有未保存修改的 a.ts → a copy.ts 脏且含未保存内容,源仍脏', async ({ window: w, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const copy = path.join(workspaceRoot, 'src/a copy.ts');
  await editA(w, a);
  await rowOf(w, a).click();
  await rowOf(w, a).press('ControlOrMeta+c');
  await rowOf(w, a).press('ControlOrMeta+v');
  await expectCopyDirty(w, a, copy);
});

test('按住 ⌥ 拖 a.ts 到同目录 → a copy.ts 脏且含未保存内容,源仍脏', async ({ window: w, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  const copy = path.join(workspaceRoot, 'src/a copy.ts');
  await editA(w, a);
  await copyDrag(w, rowOf(w, a), rowOf(w, b));
  await expectCopyDirty(w, a, copy);
});

test('复制粘贴整个 src 文件夹 → src copy/a.ts 以脏 tab 建立,含未保存内容', async ({ window: w, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const src = path.join(workspaceRoot, 'src');
  await editA(w, a);
  await rowOf(w, src).click();
  await rowOf(w, src).press('ControlOrMeta+c');
  await rowOf(w, src).press('ControlOrMeta+v');
  await expectCopyDirty(w, a, path.join(workspaceRoot, 'src copy/a.ts'));
  // 干净的 b.ts 不建 tab
  await expect(tabOf(w, path.join(workspaceRoot, 'src copy/b.ts'))).toHaveCount(0);
});

// 第 231 轮 B1:afterDelay 下从未激活的后台脏 tab 也按延迟保存(VSCode editorAutoSave 对每个变脏的工作副本单独计时)。
test('afterDelay:复制文件夹产生的后台脏副本到点后落盘、不再脏', async ({ window: w, workspaceRoot }) => {
  await waitForTestHooks(w);
  await w.evaluate(() => globalThis.__continuoTest!.setSettingValue('files.autoSave', 'afterDelay'));
  // 延迟留足:a.ts 自己在复制之后才到点保存(复制时仍脏,副本才带上未保存内容)
  await w.evaluate(() => globalThis.__continuoTest!.setSettingValue('files.autoSaveDelay', 6_000));
  const a = path.join(workspaceRoot, 'src/a.ts');
  const src = path.join(workspaceRoot, 'src');
  const copy = path.join(workspaceRoot, 'src copy/a.ts');
  await editA(w, a);
  await rowOf(w, src).click();
  await rowOf(w, src).press('ControlOrMeta+c');
  await rowOf(w, src).press('ControlOrMeta+v');
  await expect(tabOf(w, copy)).toHaveAttribute('data-dirty', 'true', { timeout: 5_000 });
  await expect(async () => expect(await readFile(copy, 'utf8')).toContain('// UNSAVED')).toPass({
    timeout: 12_000,
  });
  await expect(tabOf(w, copy)).not.toHaveAttribute('data-dirty', 'true', { timeout: 5_000 });
});

test('Markdown 编辑模式输入后立即 ⌘C ⌘V → 副本含刚输入的内容且为脏(复制前先回写防抖中的输入)', async ({
  window: w,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const copy = path.join(workspaceRoot, 'README copy.md');
  await waitForTestHooks(w);
  // 不让自动保存先把输入写盘
  await w.evaluate(() => globalThis.__continuoTest!.setSettingValue('autoSave.delayMs', 10000));
  await openWorkspaceFile(w, ['README.md']);
  await editorModeButton(w, EDITOR_MODE_EDIT).click();
  const heading = w.locator('main .milkdown h1');
  await expect(heading).toContainText('Test Workspace', { timeout: 10_000 });
  await heading.click();
  await w.keyboard.press('End');
  await w.keyboard.type('XYZ');
  // 立即复制粘贴(Milkdown 上抛防抖 ≥200ms 尚未到)
  await rowOf(w, readme).click();
  await w.keyboard.press('ControlOrMeta+c');
  await w.keyboard.press('ControlOrMeta+v');
  await expect(tabOf(w, copy)).toHaveAttribute('data-dirty', 'true', { timeout: 10_000 });
  expect(await readFile(copy, 'utf8')).toBe('# Test Workspace\n');
  await tabOf(w, copy).click();
  // 副本 tab 的编辑区(编辑 / 源码模式均可)显示刚输入的内容
  await expect(w.locator('main').getByText(/Test WorkspaceXYZ/).filter({ visible: true }).first()).toBeVisible({
    timeout: 10_000,
  });
});

/** 按住复制键,真实鼠标从 from 拖到 to(中途多次移动,保证 dragover 足够密)再松开。同 explorer-drag-copy.spec.ts。 */
async function copyDrag(w: Page, from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await w.keyboard.down(COPY_KEY);
  try {
    await w.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await w.mouse.down();
    const steps = 12;
    for (let i = 1; i <= steps; i += 1) {
      await w.mouse.move(
        a.x + a.width / 2 + ((b.x - a.x) * i) / steps,
        a.y + a.height / 2 + ((b.y + b.height / 2 - (a.y + a.height / 2)) * i) / steps,
      );
    }
    await w.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await w.mouse.up();
  } finally {
    await w.keyboard.up(COPY_KEY);
  }
}
