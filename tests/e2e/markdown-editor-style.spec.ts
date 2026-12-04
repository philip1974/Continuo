// Markdown 编辑器(Milkdown)与代码编辑器的计算样式接设计 token / 设置(单测只能钉声明,层叠在这里验)。
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, EDITOR_MODE_SOURCE, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const DOC = [
  '# Title',
  '',
  'Body text.',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  '| Col A | Col B | A very long column header text |',
  '| --- | --- | --- |',
  '| 1 | two | three three three three three three |',
  '',
].join('\n');

async function setWidth(electronApp: import('@playwright/test').ElectronApplication, width: number) {
  await electronApp.evaluate(({ BrowserWindow }, w) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.isVisible()) ?? BrowserWindow.getAllWindows()[0];
    win?.setSize(w, 900);
  }, width);
}

test('Edit:字体取 token、字号跟随 editor.fontSize、窄宽内边距收缩、表头不断词', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'style.md'), DOC);
  await openWorkspaceFile(window, ['style.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('h1')).toContainText('Title', { timeout: 10_000 });

  const styles = await pm.evaluate((el) => {
    const root = getComputedStyle(document.documentElement);
    const h1 = el.querySelector('h1')!;
    return {
      sans: root.getPropertyValue('--wm-font-sans').trim(),
      body: getComputedStyle(el).fontFamily,
      title: getComputedStyle(h1).fontFamily,
    };
  });
  expect(styles.body).not.toMatch(/Noto Sans/);
  expect(styles.title).not.toMatch(/Noto Serif/);
  expect(styles.body).toMatch(/Manrope/);
  expect(styles.title).toMatch(/Manrope/);

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.fontSize', 20));
  await expect
    .poll(() => window.locator('main .milkdown').first().evaluate((el) => getComputedStyle(el).fontSize))
    .toBe('20px');
  // 代码块占位层(CodeMirror 懒创建前 / 回收后显示)按 --crepe-base-font-size 算字号,须同样跟随设置
  expect(
    await window
      .locator('main .milkdown')
      .first()
      .evaluate((el) => getComputedStyle(el).getPropertyValue('--crepe-base-font-size').trim()),
  ).toBe('20px');

  await setWidth(electronApp, 800);
  await expect
    .poll(() => pm.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight)))
    .toBeLessThan(120);

  // 窄宽下悬停段落,块手柄仍在段落左侧且不超出编辑区左边界
  await pm.locator('p', { hasText: 'Body text.' }).hover();
  const handle = window.locator('main .milkdown .milkdown-block-handle');
  await expect(handle).toHaveAttribute('data-show', 'true');
  const pos = await pm.evaluate((el) => {
    const h = el.closest('.milkdown')!.querySelector('.milkdown-block-handle')!.getBoundingClientRect();
    const p = [...el.querySelectorAll('p')].find((x) => x.textContent === 'Body text.')!.getBoundingClientRect();
    const scroller = el.closest('.overflow-auto')!.getBoundingClientRect();
    return { handleLeft: h.left, handleRight: h.right, pLeft: p.left, scrollerLeft: scroller.left };
  });
  expect(pos.handleRight).toBeLessThanOrEqual(pos.pLeft);
  expect(pos.handleLeft).toBeGreaterThanOrEqual(pos.scrollerLeft);

  // 表头每个单词都完整落在一行内:单元格内容宽度 ≥ 最长单词宽度
  const fits = await pm.locator('th').evaluateAll((ths) =>
    ths.every((th) => {
      const cs = getComputedStyle(th);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const longest = Math.max(...(th.textContent ?? '').split(/\s+/).map((w) => ctx.measureText(w).width));
      const inner = th.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return inner + 0.5 >= longest;
    }),
  );
  expect(fits).toBe(true);
});

test('Source / 代码编辑器:底色与画布同为 --md-surface,字体取 --wm-font-mono', async ({ window }) => {
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  const cm = window.locator('main .cm-editor').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  const s = await cm.evaluate((el) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--md-surface)';
    probe.style.fontFamily = 'var(--wm-font-mono)';
    document.body.append(probe);
    const want = { bg: getComputedStyle(probe).backgroundColor, font: getComputedStyle(probe).fontFamily };
    probe.remove();
    const scroller = el.querySelector('.cm-scroller')!;
    const gutters = el.querySelector('.cm-gutters');
    return {
      want,
      bg: getComputedStyle(el).backgroundColor,
      gutterBg: gutters ? getComputedStyle(gutters).backgroundColor : want.bg,
      font: getComputedStyle(scroller).fontFamily,
    };
  });
  expect(s.bg).toBe(s.want.bg);
  expect(s.gutterBg).toBe(s.want.bg);
  expect(s.font).toBe(s.want.font);
});

// Crepe 序号盒固定 32px,只在 16px 时与首行文字对齐;覆写为随字号计算后,任意字号下序号与首行文字同一行。
test('Edit:有序列表序号与首行文字对齐(10 / 13 / 28px)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'list.md'), '1. first item\n2. second item\n');
  await openWorkspaceFile(window, ['list.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('li p').first()).toContainText('first item', { timeout: 10_000 });
  await waitForTestHooks(window);
  for (const size of [10, 13, 28]) {
    await window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.fontSize', s), size);
    await expect
      .poll(() => window.locator('main .milkdown').first().evaluate((el) => getComputedStyle(el).fontSize))
      .toBe(`${size}px`);
    // 序号文字与段落首行文字的行盒上缘之差(同字号同行高时为 0)
    const delta = await pm.evaluate((el) => {
      const textTop = (node: Element): number => {
        const r = document.createRange();
        r.selectNodeContents(node);
        return r.getClientRects()[0]!.top;
      };
      const li = el.querySelector('li')!;
      return textTop(li.querySelector('.label')!) - textTop(li.querySelector('p')!);
    });
    expect(Math.abs(delta), `fontSize ${size}px`).toBeLessThan(1);
  }
});

// 第 214 轮 B1:首块不是段落的列表项,Milkdown schema 在首块前补空段落,序号对齐这行看不见的空行、首块首行在约 60px 下方。
// GitHub / VSCode 预览标记与首块首行对齐。第 215 轮 A1:编辑模式照常显示这行空行(可进入、在首块前输入),标记对齐它;只在预览隐藏。
test('预览:列表项首块是标题 / 引用 / 代码块时,序号 / 圆点与首块首行垂直居中对齐;编辑模式与补的空行对齐(13 / 28px)', async ({ window, workspaceRoot }) => {
  writeFileSync(
    path.join(workspaceRoot, 'lead.md'),
    ['1. # Heading in item', '', '2. > quoted', '', '3. ```js', '   const a = 1;', '   ```', '', 'x', '', '- ## H2 bullet', '- ###### H6', ''].join('\n'),
  );
  await openWorkspaceFile(window, ['lead.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('li h1')).toBeVisible({ timeout: 10_000 });
  await expect(pm.locator('li .cm-line').first()).toBeVisible();
  await waitForTestHooks(window);
  for (const [mode, size] of [['edit', 13], ['edit', 28], ['preview', 13], ['preview', 28]] as const) {
    if (mode === 'preview') await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.fontSize', s), size);
    await expect
      .poll(() => window.locator('main .milkdown').first().evaluate((el) => getComputedStyle(el).fontSize))
      .toBe(`${size}px`);
    await expect(pm.locator('li .cm-line').first()).toBeVisible();
    await expect
      .poll(() =>
        pm.evaluate((el) =>
          [...el.querySelectorAll('li')].map((li) => {
            const first = [...li.querySelector('.children > .content-dom')!.children].find(
              (c) => getComputedStyle(c).display !== 'none',
            )!;
            const line = first.querySelector('.cm-line') ?? first.querySelector('p') ?? first;
            const r = document.createRange();
            r.selectNodeContents(line);
            // 空段落(只有 trailing <br>)没有文字行盒:取段落盒(上下 4px 内边距对称,中心即行中心)
            const t = first.tagName === 'P' && !first.textContent ? first.getBoundingClientRect() : r.getClientRects()[0]!;
            const l = li.querySelector('.label')!.getBoundingClientRect();
            const dy = (t.top + t.bottom) / 2 - (l.top + l.bottom) / 2;
            return `${first.tagName}:${Math.abs(dy) <= 2 ? 'ok' : dy.toFixed(1)}`;
          }),
        ),
      { message: `${mode} ${size}px` },
      )
      .toEqual(mode === 'edit' ? ['P:ok', 'P:ok', 'P:ok', 'P:ok', 'P:ok'] : ['H1:ok', 'BLOCKQUOTE:ok', 'DIV:ok', 'H2:ok', 'H6:ok']);
  }
});

// 第 215 轮 A1:编辑模式隐藏补的空段落后,浏览器的光标移动 / 点击跳过它,`- # Head` 前无法再加一段文字;预览设下的选区切回编辑后
// 空段落自己冒出来(布局跳动)
test('Edit:列表项首块前补的空行可见,点击 / ← 能进入并输入,保存为 `- intro` + `  # Head`;编辑 → 预览 → 编辑不跳动', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'lead-edit.md');
  writeFileSync(file, '- # Head\n- # Next\n\ntail\n');
  await openWorkspaceFile(window, ['lead-edit.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('li h1').first()).toContainText('Head', { timeout: 10_000 });
  const leads = pm.locator('li .content-dom > p.continuo-list-lead-empty');
  await expect(leads).toHaveCount(2);
  await expect(leads.first()).toBeVisible();
  const headTop = () => pm.locator('li h1').first().evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const top0 = await headTop();

  // 预览里选区设到空段落(恢复位置 / 点击)后切回编辑:空行一直显示,标题不跳
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(pm).toHaveAttribute('contenteditable', 'false');
  await expect(leads.first()).toBeHidden();
  await pm.locator('li h1').first().click();
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(pm).toHaveAttribute('contenteditable', 'true');
  await expect(leads.first()).toBeVisible();
  expect(await headTop()).toBe(top0);

  // 点击空行 → 输入落在标题前
  await leads.first().click();
  await window.keyboard.type('intro');
  // 第二项:光标在标题首 ← 进入空行
  await pm.locator('li h1').filter({ hasText: 'Next' }).click();
  await window.keyboard.press('Home');
  await window.keyboard.press('ArrowLeft');
  await window.keyboard.type('pre');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect(async () => {
    const content = await readFile(file, 'utf8');
    expect(content).toMatch(/^- intro\n+ {2}# Head$/m);
    expect(content).toMatch(/^- pre\n+ {2}# Next$/m);
  }).toPass({ timeout: 5_000 });
});

// 第 214 轮 B2:序号盒宽 24px,六位序号(`123456.`)盖住正文;放得下的序号位置不变。
test('Edit:六位序号不盖住正文;一位序号与正文位置不变', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'num.md'), '123456. six\n\nx\n\n1. one\n');
  await openWorkspaceFile(window, ['num.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('li p').last()).toContainText('one', { timeout: 10_000 });
  const geo = await pm.evaluate((el) =>
    [...el.querySelectorAll('li')].map((li) => {
      const textRect = (node: Element): DOMRect => {
        const r = document.createRange();
        r.selectNodeContents(node);
        return r.getClientRects()[0]!;
      };
      const liLeft = li.getBoundingClientRect().left;
      const label = textRect(li.querySelector('.label')!);
      return { labelRight: label.right - liLeft, textLeft: textRect(li.querySelector('p')!).left - liLeft };
    }),
  );
  const [six, one] = geo;
  expect(six!.labelRight, '句点不被正文覆盖').toBeLessThanOrEqual(six!.textLeft);
  // 序号盒 24px + 间隔 10px(Crepe),正文列不随序号位数变化
  expect(one!.textLeft).toBeCloseTo(34, 0);
  expect(six!.textLeft).toBeCloseTo(34, 0);
  expect(one!.labelRight).toBeLessThanOrEqual(24.5);
});

// 第 215 轮 A1-3:长序号向左伸出,窄宽预览左内边距只有 16px 起,`123456.` 被滚动容器裁掉
test('预览 / 编辑:窄宽下九位序号不被滚动容器裁掉(13 / 28px);没有长序号的文档左内边距不变', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'long-num.md'), '123456. six\n\nx\n\n123456789. nine\n\ny\n\n- a\n\n  999999999. nested\n');
  writeFileSync(path.join(workspaceRoot, 'short-num.md'), '1. one\n\nx\n\n100. hundred\n');
  await setWidth(electronApp, 760);
  await waitForTestHooks(window);
  const pm = window.locator('main .milkdown .ProseMirror');
  const clipped = () =>
    pm.evaluate((el) => {
      const scroller = el.closest('.overflow-auto')!.getBoundingClientRect();
      return {
        width: Math.round(el.getBoundingClientRect().width),
        over: [...el.querySelectorAll('ol li .label')].map((l) => {
          const r = document.createRange();
          r.selectNodeContents(l);
          return Math.round((r.getClientRects()[0]!.left - scroller.left) * 10) / 10;
        }),
      };
    });
  await openWorkspaceFile(window, ['long-num.md']);
  for (const mode of ['preview', 'edit'] as const) {
    await editorModeButton(window, mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW).click();
    await expect(pm).toHaveAttribute('contenteditable', mode === 'edit' ? 'true' : 'false');
    for (const size of [13, 28]) {
      await window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.fontSize', s), size);
      await expect
        .poll(() => window.locator('main .milkdown').first().evaluate((el) => getComputedStyle(el).fontSize))
        .toBe(`${size}px`);
      const g = await clipped();
      expect(g.width, '编辑区够窄').toBeLessThanOrEqual(560);
      expect(g.over).toHaveLength(3);
      for (const left of g.over) expect(left, `${mode} ${size}px:序号左缘不越过滚动容器左缘 ${JSON.stringify(g)}`).toBeGreaterThanOrEqual(0);
    }
  }
  // 序号短的文档:左内边距仍是原值(预览 clamp(16px, 6%, 120px))
  await openWorkspaceFile(window, ['short-num.md']);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(pm.locator('li p').last()).toContainText('hundred', { timeout: 10_000 });
  for (const size of [13, 28]) {
    await window.evaluate((s) => globalThis.__continuoTest!.setSettingValue('editor.fontSize', s), size);
    await expect
      .poll(() =>
        pm.evaluate((el, s) => {
          const pad = parseFloat(getComputedStyle(el).paddingLeft);
          const base = Math.min(120, Math.max(16, el.getBoundingClientRect().width * 0.06));
          return s === 13 ? Math.abs(pad - base) < 0.5 : pad >= base;
        }, size),
      )
      .toBe(true);
  }
});

test('代码块工具条键盘可见(WCAG 2.4.7):预览 Tab 到复制按钮可见且有焦点环,语言按钮不显示;编辑模式光标进代码块时工具条可见', async ({
  window,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'style.md'), DOC);
  await openWorkspaceFile(window, ['style.md']);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('h1')).toHaveText('Title', { timeout: 10_000 });
  const block = pm.locator('.milkdown-code-block');
  await expect(block.locator('.language-button')).toBeHidden();
  await pm.focus();
  await window.keyboard.press('Tab');
  const focused = window.locator(':focus');
  await expect(focused).toHaveCount(1);
  expect(await focused.evaluate((el) => !!el.closest('.milkdown-code-block .tools-button-group'))).toBe(true);
  await expect(focused).toHaveCSS('opacity', '1');
  await expect(focused).toHaveCSS('outline-style', 'solid');
  await expect(focused).toHaveCSS('outline-width', '1px');
  await window.screenshot({ path: test.info().outputPath('md-codeblock-focus-preview.png') });

  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const editBlock = window.locator('main .milkdown .ProseMirror .milkdown-code-block');
  await editBlock.locator('.cm-content').click();
  await window.mouse.move(0, 0); // 不靠 :hover
  await expect(editBlock.locator('.language-button')).toHaveCSS('opacity', '1');
  await expect(editBlock.locator('.tools-button-group > button').first()).toHaveCSS('opacity', '1');
});

// 第一百九十六轮 A1:语言按钮展开箭头瞬间换向(Crepe 原 200ms 旋转,VSCode 箭头无过渡);减少动态效果下块手柄(transition: all 含位移)不补间。
test('代码块语言按钮箭头无旋转过渡;reduce 下块手柄不过渡', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'style.md'), DOC);
  await openWorkspaceFile(window, ['style.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const editBlock = window.locator('main .milkdown .ProseMirror .milkdown-code-block');
  await editBlock.locator('.cm-content').click();
  const icon = editBlock.locator('.language-button .expand-icon');
  await expect(icon).toHaveCSS('transition-duration', '0s');
  await editBlock.locator('.language-button').click();
  await expect(editBlock.locator('.language-button')).toHaveAttribute('data-expanded', 'true');
  // 展开后下一帧箭头已在终态(无进行中的动画)
  expect(await icon.evaluate((el) => el.getAnimations().length)).toBe(0);
  await expect(icon).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)');
  await window.keyboard.press('Escape');

  const handle = window.locator('main .milkdown .milkdown-block-handle').first();
  await expect(handle).toHaveCSS('transition-duration', '0.2s');
  await window.emulateMedia({ reducedMotion: 'reduce' });
  await expect(handle).toHaveCSS('transition-duration', '0s');
});

// 第九十六轮审计 A 组 2(Milkdown 7.23.1 升级回归,Milkdown/milkdown#2549):Crepe CSS 不再给 .cm-editor / .cm-gutters 上色,
// 代码块编辑区取了代码编辑器外观的 --md-surface,与外框 --crepe-color-surface 两种底色。四套主题下代码块 / 公式块内外同色。
for (const theme of ['dark', 'light', 'hcDark', 'hcLight'] as const) {
  test(`Edit:${theme} 代码块 / 公式块编辑区与 gutter 底色 = 外框底色(--crepe-color-surface)`, async ({ window, workspaceRoot }) => {
    await waitForTestHooks(window);
    await window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.theme', v), theme);
    writeFileSync(path.join(workspaceRoot, 'blocks.md'), '# T\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n$$\na = b\n$$\n');
    await openWorkspaceFile(window, ['blocks.md']);
    await editorModeButton(window, EDITOR_MODE_EDIT).click();
    const blocks = window.locator('main .milkdown .ProseMirror .milkdown-code-block');
    await expect(blocks).toHaveCount(2, { timeout: 10_000 });
    await expect(blocks.locator('.cm-editor')).toHaveCount(2);
    const colors = await blocks.evaluateAll((els) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--crepe-color-surface)';
      els[0]!.closest('.milkdown')!.append(probe); // --crepe-* 定义在 .milkdown 上
      const want = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return els.map((el) => {
        const cm = el.querySelector('.cm-editor')!;
        const gutters = cm.querySelector('.cm-gutters');
        return {
          want,
          frame: getComputedStyle(el).backgroundColor,
          editor: getComputedStyle(cm).backgroundColor,
          gutters: gutters ? getComputedStyle(gutters).backgroundColor : null,
        };
      });
    });
    for (const c of colors) {
      expect(c.frame).toBe(c.want);
      expect(c.editor).toBe(c.want);
      if (c.gutters !== null) expect(c.gutters).toBe(c.want);
    }
    const shots = process.env['UI307_SHOTS_DIR'];
    if (shots) await window.screenshot({ path: path.join(shots, `codeblock-${theme}.png`) });
  });
}

// 第 238 轮 B 组 1:编辑模式正文选区原用 Crepe 的 --crepe-color-selected(surface-container-highest),深色下几乎看不见,且与
// 源码模式(CodeMirror)选区色不一致。现同代码编辑器:获焦 --md-editor-selection、失焦 --md-editor-selection-inactive。
for (const theme of ['dark', 'hcDark'] as const) {
  test(`${theme}:编辑模式正文 ::selection 与源码模式选区色一致(获焦 / 失焦)`, async ({ window, workspaceRoot }) => {
    await waitForTestHooks(window);
    await window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.theme', v), theme);
    writeFileSync(path.join(workspaceRoot, 'sel.md'), '# T\n\nBody text here.\n');
    await openWorkspaceFile(window, ['sel.md']);

    // 源码模式:获焦 / 失焦时 CodeMirror 选区层的底色
    await editorModeButton(window, EDITOR_MODE_SOURCE).click();
    const content = window.locator('main .cm-content').first();
    await expect(content).toContainText('Body text here.', { timeout: 10_000 });
    await content.click();
    await window.keyboard.press('ControlOrMeta+a');
    const selBg = () => window.locator('main .cm-selectionBackground').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const sourceFocused = await selBg();
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(window.locator('main .cm-editor').first()).not.toHaveClass(/\bcm-focused\b/);
    const sourceBlurred = await selBg();
    expect(sourceFocused).not.toBe(sourceBlurred);

    // 编辑模式:正文段落 ::selection
    await editorModeButton(window, EDITOR_MODE_EDIT).click();
    const para = window.locator('main .milkdown .ProseMirror p', { hasText: 'Body text here.' });
    await expect(para).toBeVisible({ timeout: 10_000 });
    await para.click();
    await expect(window.locator('main .milkdown .ProseMirror')).toHaveClass(/\bProseMirror-focused\b/);
    const paraSel = () => para.evaluate((el) => getComputedStyle(el, '::selection').backgroundColor);
    expect(await paraSel()).toBe(sourceFocused);
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(window.locator('main .milkdown .ProseMirror')).not.toHaveClass(/\bProseMirror-focused\b/);
    expect(await paraSel()).toBe(sourceBlurred);
  });
}

// 第 239 轮 A1-1:上面的获焦选区规则与 Crepe「选区透明」规则同特异性、后加载,节点选中 / 选中单元格时又画出原生选区。
test('dark:节点选中(分隔线)/ 选中单元格时正文 ::selection 透明;普通段落仍为编辑器选区色', async ({ window, workspaceRoot }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'dark'));
  writeFileSync(path.join(workspaceRoot, 'nodes.md'), '# T\n\nBody text here.\n\n---\n\n| A1 | B1 |\n| --- | --- |\n| A2 | B2 |\n');
  await openWorkspaceFile(window, ['nodes.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  const para = pm.locator('p', { hasText: 'Body text here.' });
  await expect(para).toBeVisible({ timeout: 10_000 });
  const selBg = (loc: import('@playwright/test').Locator) => loc.evaluate((el) => getComputedStyle(el, '::selection').backgroundColor);
  const editorSel = await window.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--md-editor-selection)';
    document.body.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  const TRANSPARENT = 'rgba(0, 0, 0, 0)';

  await para.click();
  await expect(pm).toHaveClass(/\bProseMirror-focused\b/);
  expect(await selBg(para)).toBe(editorSel);

  // 点分隔线 → 节点选中
  const hr = pm.locator('hr');
  await hr.click();
  await expect(pm.locator('.ProseMirror-selectednode')).toHaveCount(1);
  await expect(pm).toHaveClass(/\bProseMirror-focused\b/);
  expect(await selBg(pm.locator('.ProseMirror-selectednode'))).toBe(TRANSPARENT);
  // 节点 / 单元格选区不可见(Selection.visible = false)→ ProseMirror-hideselection,整篇不画原生选区
  await expect(pm).toHaveClass(/\bProseMirror-hideselection\b/);
  expect(await selBg(para)).toBe(TRANSPARENT);

  // A1 末尾 ⇧→ 越过单元格边界 → 单元格选区(prosemirror-tables shiftArrow)
  await pm.locator('td, th').filter({ hasText: 'A1' }).first().click();
  await window.keyboard.press('End');
  await window.keyboard.press('Shift+ArrowRight');
  await expect(pm.locator('.selectedCell').first()).toBeVisible();
  // CellSelection 同样不可见 → hideselection 已让整篇透明
  await expect(pm).toHaveClass(/\bProseMirror-hideselection\b/);
  expect(await selBg(pm.locator('.selectedCell p').first())).toBe(TRANSPARENT);
  // 单独证明 .selectedCell 规则:同步去掉根元素的 hideselection 类(读完即放回)后,选中单元格内仍透明
  expect(
    await pm.evaluate((root) => {
      root.classList.remove('ProseMirror-hideselection');
      try {
        return getComputedStyle(root.querySelector('.selectedCell p')!, '::selection').backgroundColor;
      } finally {
        root.classList.add('ProseMirror-hideselection');
      }
    }),
  ).toBe(TRANSPARENT);

  // 回到普通文字选区:hideselection 去掉,段落恢复编辑器选区色
  await para.click();
  await expect(pm).not.toHaveClass(/\bProseMirror-hideselection\b/);
  expect(await selBg(para)).toBe(editorSel);
});

// 第 142 轮 B 组 1:代码块的「当前行」底色只在该代码块获焦且可编辑时画(失焦的代码块不再每块第 1 行都带底;只读预览不画 ——
// VSCode Markdown 预览无当前行);普通代码编辑器(此处 Source 模式)失焦照常画。高对比度同一条件(见 high-contrast-theme.spec)。
for (const theme of ['dark', 'light'] as const) {
  test(`${theme}:Markdown 代码块当前行只在获焦的编辑中代码块画;预览不画;代码编辑器失焦照画`, async ({ window, workspaceRoot }) => {
    await waitForTestHooks(window);
    await window.evaluate((v) => globalThis.__continuoTest!.setSettingValue('general.theme', v), theme);
    writeFileSync(path.join(workspaceRoot, 'blocks.md'), '# T\n\nBody text.\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n```js\nconst c = 3;\n```\n');
    await openWorkspaceFile(window, ['blocks.md']);
    await editorModeButton(window, EDITOR_MODE_EDIT).click();
    const blocks = window.locator('main .milkdown .ProseMirror .milkdown-code-block');
    await expect(blocks.locator('.cm-editor')).toHaveCount(2, { timeout: 10_000 });
    await window.mouse.move(0, 0);
    /** 各代码块当前行(及当前行号)的底色:当前行底色是 background-image 覆盖层(见 code-editor-theme),行号栏读 background-color。 */
    const activeBgs = () =>
      blocks.evaluateAll((els) =>
        els.map((el) => {
          const line = el.querySelector('.cm-activeLine');
          const gutter = el.querySelector('.cm-activeLineGutter');
          return [
            line ? `${getComputedStyle(line).backgroundColor} ${getComputedStyle(line).backgroundImage}` : null,
            gutter ? getComputedStyle(gutter).backgroundColor : null,
          ];
        }),
      );
    const NONE = 'rgba(0, 0, 0, 0)';
    const NO_LINE = `${NONE} none`;

    await window.locator('main .milkdown .ProseMirror p', { hasText: 'Body text.' }).click();
    await expect.poll(activeBgs).toEqual([[NO_LINE, NONE], [NO_LINE, NONE]]);

    await blocks.nth(0).locator('.cm-content').click();
    await expect(blocks.nth(0).locator('.cm-editor')).toHaveClass(/\bcm-focused\b/);
    await expect.poll(async () => (await activeBgs())[0]![0]).not.toBe(NO_LINE);
    expect((await activeBgs())[1]).toEqual([NO_LINE, NONE]);

    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(editorModeButton(window, EDITOR_MODE_PREVIEW)).toHaveAttribute('aria-checked', 'true');
    await expect(blocks.locator('.cm-editor')).toHaveCount(2, { timeout: 10_000 });
    await blocks.nth(0).locator('.cm-content').click();
    await window.mouse.move(0, 0);
    await expect.poll(activeBgs).toEqual([[NO_LINE, NONE], [NO_LINE, NONE]]);

    // 普通代码编辑器(Markdown Source):失焦仍画当前行(VSCode renderLineHighlightOnlyWhenFocus 默认 false)
    await editorModeButton(window, EDITOR_MODE_SOURCE).click();
    const source = window.locator('main .cm-editor').first();
    await expect(source.locator('.cm-activeLine')).toHaveCount(1, { timeout: 10_000 });
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(source).not.toHaveClass(/\bcm-focused\b/);
    expect(await source.locator('.cm-activeLine').evaluate((el) => getComputedStyle(el).backgroundImage)).toMatch(/linear-gradient/);
  });
}
