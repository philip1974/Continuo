// 当前行高亮与折叠控件的真实计算样式(VSCode 默认 renderLineHighlight 'line'、showFoldingControls 'mouseover'):
// 有非空选区时内容区不画当前行底色,行号栏不画底色;展开态折叠标记只在鼠标停在行号栏时显示,已折叠的一直显示。
// BDD: src/__tests__/code-editor-theme/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui527-cl-ws-'));
    writeFileSync(path.join(root, 'c.ts'), 'function f() {\n  return 1;\n}\nconst x = 2;\n');
    writeFileSync(
      path.join(root, 'm.ts'),
      'const a = 0;\n<<<<<<< HEAD\nconst mine = 1;\nconst mine2 = 2;\n=======\nconst theirs = 1;\n>>>>>>> feature\nconst z = 3;\n',
    );
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const css = (window: Page, selector: string, prop: string) =>
  window.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
/** 计算样式里 background-image 的渐变层数(当前行 / 查找范围是 background-image 覆盖层,见 code-editor-theme)。 */
const layers = (image: string) => image.match(/linear-gradient\(/g)?.length ?? 0;
/** 折叠标记的不透明度;仍有过渡在进行时返回 `transitioning …`(不把渐变中途的值当结果)。 */
const markerOpacity = (window: Page, line: number) =>
  window
    .locator('.cm-foldGutter .cm-gutterElement')
    .nth(line) // 第 0 个是测宽用的 spacer
    .locator('span')
    .evaluate((el) => {
      const opacity = getComputedStyle(el).opacity;
      return el.getAnimations().length === 0 ? opacity : `transitioning ${opacity}`;
    });
/** 行号栏是否处于悬停态(鼠标移动已被处理)。 */
const guttersHovered = (window: Page) => window.locator('.cm-gutters').first().evaluate((el) => el.matches(':hover'));

test('有非空选区时不画当前行底色,行号栏不画底色;折叠标记悬停行号栏才显示,已折叠的常显', async ({ window }) => {
  await openWorkspaceFile(window, ['c.ts']);
  const content = window.locator('.cm-content').first();
  await expect(content).toContainText('return 1');

  // 光标在第 2 行:内容区有当前行底色,行号栏无底色、当前行号换色
  await window.locator('.cm-line').nth(1).click();
  await expect(window.locator('.cm-activeLine')).toHaveText('  return 1;');
  const lineBg = await css(window, '.cm-activeLine', 'background-image');
  expect(layers(lineBg)).toBe(1);
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(TRANSPARENT);
  expect(await css(window, '.cm-activeLineGutter', 'background-color')).toBe(TRANSPARENT);
  const activeNumber = await css(window, '.cm-lineNumbers .cm-activeLineGutter', 'color');
  const otherNumber = await css(window, '.cm-lineNumbers .cm-gutterElement:not(.cm-activeLineGutter)', 'color');
  expect(activeNumber).not.toBe(otherNumber);

  // 选中文字:内容区当前行底色消失,当前行号色不变
  await window.keyboard.press('Home'); // 单击行中央落在行尾
  await window.keyboard.press('Shift+End');
  await expect(window.locator('.cm-editor').first()).toHaveClass(/cm-selectionNotEmpty/);
  expect(await css(window, '.cm-activeLine', 'background-image')).toBe('none');
  expect(await css(window, '.cm-lineNumbers .cm-activeLineGutter', 'color')).toBe(activeNumber);
  // 收回空选区:底色回来
  await window.keyboard.press('End');
  await expect(window.locator('.cm-editor').first()).not.toHaveClass(/cm-selectionNotEmpty/);
  expect(await css(window, '.cm-activeLine', 'background-image')).toBe(lineBg);

  // 鼠标在正文:展开态折叠标记透明;移到行号栏:显示。
  // 确定性读数:真实系统鼠标事件(并发时别的窗口出现 / 指针移动)会让窗口丢掉 Playwright 设的悬停态(实测悬停后
  // 不久 .cm-gutters:hover 变回 false、标记回到 0),故每次读数前重新悬停,并连同悬停态一起断言;关掉过渡(减少动态效果,
  // 产品规则 transition: none),悬停与读数之间没有 0.5s 渐变窗口(渐变规则本身由单测覆盖)。
  await window.emulateMedia({ reducedMotion: 'reduce' });
  const hoverThenRead = async (target: Locator) => {
    await target.hover();
    return `${(await guttersHovered(window)) ? 'gutter hovered' : 'gutter not hovered'} / ${await markerOpacity(window, 1)}`;
  };
  await expect.poll(() => hoverThenRead(window.locator('.cm-line').nth(3))).toBe('gutter not hovered / 0');
  await expect.poll(() => hoverThenRead(window.locator('.cm-lineNumbers .cm-gutterElement').nth(2))).toBe('gutter hovered / 1');

  // 折起第 1 行,鼠标移回正文:已折叠的标记一直显示
  await window.locator('.cm-foldGutter .cm-gutterElement').nth(1).locator('span').click();
  await expect(window.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect(window.locator('.cm-foldGutter .cm-gutterElement.cm-foldClosed')).toHaveCount(1);
  await expect.poll(() => hoverThenRead(window.locator('.cm-line').nth(1))).toBe('gutter not hovered / 1');
  await expect(window.locator('.cm-foldGutter .cm-gutterElement.cm-foldClosed')).toHaveCount(1);
  await window.emulateMedia({ reducedMotion: null });
});

// 选区非空时只是不画当前行这一层,光标行上的其它整行底色照旧(VSCode 当前行是独立一层;第 155 轮:曾被刷成透明)。
test('有选区时光标行上的查找范围底色照旧(在选区中查找)', async ({ window }) => {
  await openWorkspaceFile(window, ['c.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('return 1');
  // 选中第 1–2 行(光标停在第 2 行),打开查找并开「在选区中查找」
  await window.locator('.cm-line').nth(0).click();
  await window.keyboard.press('Home');
  await window.keyboard.press('Shift+ArrowDown');
  await window.keyboard.press('Shift+End');
  await window.keyboard.press('ControlOrMeta+KeyF');
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+KeyL' : 'Alt+KeyL');
  await expect(window.locator('.cm-line.cm-findScope')).toHaveCount(2);
  await expect(window.locator('.cm-editor').first()).toHaveClass(/cm-selectionNotEmpty/);
  const scopeBg = await css(window, '.cm-line.cm-findScope:not(.cm-activeLine)', 'background-image');
  expect(layers(scopeBg)).toBe(1);
  expect(await css(window, '.cm-line.cm-findScope.cm-activeLine', 'background-image')).toBe(scopeBg);
});

// 整行装饰两层叠加(VSCode 冲突装饰与查找范围装饰各画一层):冲突色(background-color)与查找范围(background-image
// 覆盖层)同在一行时都可见。第 156 轮:冲突底色抬到 .cm-line 优先级后把查找范围底色整个盖掉。
test('合并冲突块里「在选区中查找」:冲突底色与查找范围底色两层都可见', async ({ window }) => {
  await openWorkspaceFile(window, ['m.ts']);
  await expect(window.locator('.cm-merge-current-content')).toHaveCount(2);
  const contentBg = await css(window, '.cm-merge-current-content', 'background-color');
  expect(contentBg).not.toBe(TRANSPARENT);
  // 选中两行当前内容,开「在选区中查找」
  await window.locator('.cm-line', { hasText: 'const mine = 1;' }).click();
  await window.keyboard.press('Home');
  await window.keyboard.press('Shift+ArrowDown');
  await window.keyboard.press('Shift+End');
  await window.keyboard.press('ControlOrMeta+KeyF');
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+KeyL' : 'Alt+KeyL');
  const scoped = window.locator('.cm-line.cm-findScope.cm-merge-current-content');
  await expect(scoped).toHaveCount(2);
  for (const line of await scoped.all()) {
    const [color, image] = await line.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).backgroundImage]);
    expect(color).toBe(contentBg);
    expect(layers(image)).toBe(1);
  }
  // 点回范围内收起选区(范围保留):光标行上冲突色、查找范围、当前行三层都在
  await window.locator('.cm-line', { hasText: 'const mine2 = 2;' }).click();
  await expect(window.locator('.cm-editor').first()).not.toHaveClass(/cm-selectionNotEmpty/);
  await expect(scoped).toHaveCount(2);
  const active = window.locator('.cm-line.cm-activeLine.cm-findScope.cm-merge-current-content');
  await expect(active).toHaveText('const mine2 = 2;');
  expect(await active.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(contentBg);
  expect(layers(await active.evaluate((el) => getComputedStyle(el).backgroundImage))).toBe(2);
  // 强制颜色:底色 / 渐变交给系统,查找范围改画虚线框,仍可辨
  await window.emulateMedia({ forcedColors: 'active' });
  await expect.poll(() => scoped.first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('dotted');
  await window.emulateMedia({ forcedColors: 'none' });
});

test('光标行上的合并冲突块底色照旧,当前行底色叠在其上(无选区 / 有选区)', async ({ window }) => {
  await openWorkspaceFile(window, ['m.ts']);
  await expect(window.locator('.cm-merge-current-content')).toHaveCount(2);
  const contentBg = await css(window, '.cm-merge-current-content', 'background-color');
  const headerBg = await css(window, '.cm-merge-current-header', 'background-color');
  expect(contentBg).not.toBe(TRANSPARENT);
  // 在「const mine = 1;」里选中一段
  await window.locator('.cm-line', { hasText: 'const mine = 1;' }).click();
  // 无选区:冲突色同样不被当前行底色盖掉,当前行底色叠在上面(冲突装饰与当前行在 VSCode 是两层)
  await expect(window.locator('.cm-editor').first()).not.toHaveClass(/cm-selectionNotEmpty/);
  await expect(window.locator('.cm-activeLine')).toHaveText('const mine = 1;');
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(contentBg);
  expect(layers(await css(window, '.cm-activeLine', 'background-image'))).toBe(1);
  await window.keyboard.press('Home');
  await window.keyboard.press('Shift+End');
  await expect(window.locator('.cm-editor').first()).toHaveClass(/cm-selectionNotEmpty/);
  await expect(window.locator('.cm-activeLine')).toHaveText('const mine = 1;');
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(contentBg);
  expect(await css(window, '.cm-activeLine', 'background-image')).toBe('none');
  // 选区跨到标记行(光标停在 <<<<<<< 行):标记行底色同样保留
  await window.keyboard.press('Shift+ArrowUp');
  await expect(window.locator('.cm-activeLine')).toHaveText(/<<<<<<< HEAD/);
  expect(await css(window, '.cm-activeLine', 'background-color')).toBe(headerBg);
});
