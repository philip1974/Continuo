// 诊断面板(⇧⌘M / Ctrl+Shift+M,CodeMirror lint 面板;BDD: src/__tests__/editor-language-commands/ 诊断面板):
// 列表获焦有可见焦点环;点 ×(键盘 Space / 鼠标)、列表获焦时再按 ⇧⌘M 关闭后焦点回编辑器正文,接着打字进编辑器(第 241 轮 B 组)。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const content = (window: Page) => window.locator('main .cm-content').first();
const panel = (window: Page) => window.locator('main .cm-panel-lint');

async function openPanel(window: Page): Promise<void> {
  await content(window).click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(panel(window).locator('ul[role=listbox]')).toBeFocused();
}

/** 焦点在编辑器正文:打一个字符进文档。 */
async function expectTypingIntoEditor(window: Page, ch: string): Promise<void> {
  await expect(content(window)).toBeFocused();
  await window.keyboard.type(ch);
  await expect(content(window)).toContainText(ch);
}

test('诊断面板:列表焦点环;× / ⇧⌘M 关闭后焦点回编辑器', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'a.ts'), 'export const a = 1;\n');
  await openWorkspaceFile(window, ['a.ts']);
  await expect(content(window)).toBeVisible({ timeout: 10_000 });

  await openPanel(window);
  const ring = await panel(window)
    .locator('ul')
    .evaluate((el) => {
      const s = getComputedStyle(el);
      const probe = document.createElement('div');
      probe.style.color = 'var(--md-focus-ring)';
      document.body.appendChild(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, token };
    });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBe('1px');
  expect(ring.color).toBe(ring.token);

  // Tab 到 × → Space
  await window.keyboard.press('Tab');
  await expect(panel(window).locator('button[name=close]')).toBeFocused();
  await window.keyboard.press('Space');
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'x');

  // 鼠标点 ×
  await openPanel(window);
  await panel(window).locator('button[name=close]').click();
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'y');

  // 列表获焦再按 ⇧⌘M → 关闭
  await openPanel(window);
  await window.keyboard.press('ControlOrMeta+Shift+KeyM');
  await expect(panel(window)).toHaveCount(0);
  await expectTypingIntoEditor(window, 'z');
});

// 第 242 轮 A1:Markdown 代码块里 Tab 到 × 再 ⇧Tab 回列表(键盘焦点,:focus-visible 命中),焦点环同代码编辑器内嵌 -1px;
// 此前 milkdown-font-override.css 正文可聚焦元素的外扩规则(offset 1px)特异性更高,盖过诊断列表的内嵌焦点环。
test('诊断面板:Markdown 代码块与代码编辑器键盘回到列表,焦点环均内嵌 -1px', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(workspaceRoot, 'code.md'), '# Code\n\n```js\nconst b = 2;\n```\n');
  const listRing = async (root: string) => {
    const p = window.locator(`${root} .cm-panel-lint`);
    await window.keyboard.press('ControlOrMeta+Shift+KeyM');
    const list = p.locator('ul[role=listbox]');
    await expect(list).toBeFocused();
    await window.keyboard.press('Tab');
    await expect(p.locator('button[name=close]')).toBeFocused();
    await window.keyboard.press('Shift+Tab');
    await expect(list).toBeFocused();
    return list.evaluate((el) => {
      const s = getComputedStyle(el);
      return { fv: el.matches(':focus-visible'), style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset };
    });
  };
  const expected = { fv: true, style: 'solid', width: '1px', offset: '-1px' };

  await openWorkspaceFile(window, ['a.ts']);
  await expect(content(window)).toBeVisible({ timeout: 10_000 });
  await content(window).click();
  expect(await listRing('main')).toEqual(expected);
  await window.keyboard.press('Escape');

  await openWorkspaceFile(window, ['code.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const block = window.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(block).toContainText('const b = 2;', { timeout: 10_000 });
  await block.click();
  expect(await listRing('main .milkdown .milkdown-code-block')).toEqual(expected);
});

// 第 243 轮 A1:Markdown 代码块里 CodeMirror 面板按钮(诊断面板 ×、查找 / 替换面板各按钮)键盘焦点环同代码编辑器 2px;此前
// milkdown-font-override.css 正文可聚焦元素的外扩规则(1px,特异性更高)盖过 code-editor-theme 的 2px 按钮焦点环。
test('CodeMirror 面板按钮:Markdown 代码块与代码编辑器键盘焦点环一致(2px)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(workspaceRoot, 'code.md'), '# Code\n\n```js\nconst b = 2;\n```\n');
  const ringOf = (el: Element) => {
    const s = getComputedStyle(el);
    return {
      name: el.getAttribute('name'),
      fv: el.matches(':focus-visible'),
      style: s.outlineStyle,
      width: s.outlineWidth,
      offset: s.outlineOffset,
    };
  };
  const panelRings = async (root: string, editor: string) => {
    await window.locator(editor).click();
    await window.keyboard.press('ControlOrMeta+Shift+KeyM');
    const lint = window.locator(`${root} .cm-panel-lint`);
    await expect(lint.locator('ul[role=listbox]')).toBeFocused();
    await window.keyboard.press('Tab');
    const close = lint.locator('button[name=close]');
    await expect(close).toBeFocused();
    const rings = [await close.evaluate(ringOf)];
    await window.keyboard.press('Shift+Tab');
    await window.keyboard.press('ControlOrMeta+Shift+KeyM');
    await expect(lint).toHaveCount(0);

    // 「替换」:空选区先聚焦查找框,查找框获焦时再按进替换框(VSCode StartFindReplaceAction)
    const replaceKey = process.platform === 'darwin' ? 'Meta+Alt+KeyF' : 'Control+KeyH';
    await window.keyboard.press(replaceKey);
    const search = window.locator(`${root} .cm-search`);
    await expect(search.locator('[name="search"]')).toBeFocused();
    await window.keyboard.press(replaceKey);
    await expect(search.locator('input[name="replace"]')).toBeFocused();
    for (const name of ['replace', 'replaceAll', 'close']) {
      const btn = search.locator(`button[name=${name}]`);
      await btn.focus(); // 上一次交互是键盘(在输入框里),程序化聚焦同样命中 :focus-visible
      rings.push(await btn.evaluate(ringOf));
    }
    await window.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
    return rings;
  };
  const expected = ['close', 'replace', 'replaceAll', 'close'].map((name) => ({
    name,
    fv: true,
    style: 'solid',
    width: '2px',
    offset: '1px',
  }));

  await openWorkspaceFile(window, ['a.ts']);
  await expect(content(window)).toBeVisible({ timeout: 10_000 });
  expect(await panelRings('main', 'main .cm-content')).toEqual(expected);

  await openWorkspaceFile(window, ['code.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const block = 'main .milkdown .milkdown-code-block';
  await expect(window.locator(`${block} .cm-content`)).toContainText('const b = 2;', { timeout: 10_000 });
  expect(await panelRings(block, `${block} .cm-content`)).toEqual(expected);
});
