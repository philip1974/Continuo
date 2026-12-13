// 图片预览与 Markdown 相对路径图片(见 src/__tests__/editor-image-preview/README.md)。
// 回归:打开 .png 弹「文件是二进制或非 UTF-8」;md 里 `![](./q.png)` 请求 out/renderer/q.png 显示破图。
import { chmodSync, existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, editorTab, openWorkspaceFile } from './helpers/editor';
import { EXPLORER_RENAME } from './helpers/explorer';

/** w×h RGBA PNG:左半不透明蓝、右半全透明(验证棋盘格底)。 */
function makePng(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 4);
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 4;
      if (x < w / 2) {
        raw[p] = 40;
        raw[p + 1] = 110;
        raw[p + 2] = 230;
        raw[p + 3] = 255;
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const VIEWER = /^(q\.png，图片预览|q\.png, Image Preview|q\.png, 이미지 미리 보기)$/;
const NOT_UTF8_TOAST = /UTF-8/;
/** errors.FS_NOT_UTF8 三语。 */
const BINARY_MESSAGE = /二进制或非 UTF-8|binary or not UTF-8|바이너리이거나/;
/** errors.FS_DENIED 三语(的关键词)。 */
const DENIED = /拒绝访问|denied|거부/i;

test('打开 png → 只读图片视图(显示图片与尺寸),无 UTF-8 错误;⌘S 不改文件', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'img'));
  const png = makePng(64, 48);
  const file = path.join(workspaceRoot, 'img', 'q.png');
  writeFileSync(file, png);
  await openWorkspaceFile(window, ['img', 'q.png']);

  const viewer = window.getByRole('img', { name: VIEWER });
  await expect(viewer).toBeVisible({ timeout: 10_000 });
  const img = viewer.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
  await expect(window.getByText(/64x48 · /)).toBeVisible();
  await expect(window.getByText(NOT_UTF8_TOAST)).toHaveCount(0);

  await viewer.focus();
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect(window.getByText(NOT_UTF8_TOAST)).toHaveCount(0);
  expect((await readFile(file)).equals(png)).toBe(true);
});

test('Markdown 相对图片在编辑 / 预览模式加载,工作区外图片不加载(alt 占位),保存后源文本不变', async ({
  window,
  workspaceRoot,
}) => {
  mkdirSync(path.join(workspaceRoot, 'img'));
  writeFileSync(path.join(workspaceRoot, 'img', 'q.png'), makePng(64, 48));
  const outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-out-'));
  try {
    const outPng = path.join(outside, 'secret.png');
    writeFileSync(outPng, makePng(8, 8));
    const doc = path.join(workspaceRoot, 'doc.md');
    // 相对路径指到工作区外(`/` 开头在工作区内文档里相对工作区文件夹,不再是磁盘绝对路径)
    const outRel = path.relative(workspaceRoot, outPng).split(path.sep).join('/');
    writeFileSync(doc, `# Images\n\n![logo](./img/q.png)\n\n![out](${outRel})\n`);
    await openWorkspaceFile(window, ['doc.md']);

    for (const mode of [EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW]) {
      await editorModeButton(window, mode).click();
      const pm = window.locator('main .milkdown .ProseMirror');
      const logo = pm.locator('.co-md-image img[alt="logo"]');
      await expect(logo).toHaveAttribute('src', /^data:image\/png;base64,/, { timeout: 10_000 });
      await expect.poll(() => logo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
      // 工作区外:不加载,alt 文字占位(不是破图)
      await expect(pm.locator('.co-md-image img[alt="out"]')).toHaveCount(0);
      await expect(pm.locator('.co-md-image [role="img"]', { hasText: 'out' })).toBeVisible();
    }

    await editorModeButton(window, EDITOR_MODE_EDIT).click();
    const pm = window.locator('main .milkdown .ProseMirror');
    await pm.locator('h1').click();
    await window.keyboard.press('End');
    await window.keyboard.type(' edited');
    await window.keyboard.press('ControlOrMeta+KeyS');
    await expect(async () => {
      const content = await readFile(doc, 'utf8');
      expect(content).toContain('# Images edited');
      expect(content).toContain('![logo](./img/q.png)');
      expect(content).toContain(`![out](${outRel})`);
    }).toPass({ timeout: 5_000 });
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('编辑模式键入 `![pic](./img/q.png)` → 转成图片并加载;保存后源文本原样(无转义)', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'img'));
  writeFileSync(path.join(workspaceRoot, 'img', 'q.png'), makePng(64, 48));
  const doc = path.join(workspaceRoot, 'typed.md');
  writeFileSync(doc, '# Typed\n\nx\n');
  await openWorkspaceFile(window, ['typed.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await pm.locator('p', { hasText: 'x' }).click();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('![pic](./img/q.png)');
  const img = pm.locator('.co-md-image img[alt="pic"]');
  await expect(img).toHaveAttribute('src', /^data:image\/png;base64,/, { timeout: 10_000 });
  await window.screenshot({ path: test.info().outputPath('md-insert-img.png') });
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect(async () => {
    const content = await readFile(doc, 'utf8');
    expect(content).toContain('![pic](./img/q.png)');
    expect(content).not.toContain('\\[');
  }).toPass({ timeout: 5_000 });
});

// 回归(第 296 轮):预览里的本地图片在磁盘上变化后不刷新(只在 nodeView 创建时读一次)。VSCode #updateImageWatchers 变化即刷新。
test('Markdown 本地图片外部替换 / 删除 / 再建 → 全部引用原地刷新(预览与编辑模式)', async ({ window, workspaceRoot }) => {
  const png = path.join(workspaceRoot, 'q.png');
  writeFileSync(png, makePng(1, 1));
  writeFileSync(path.join(workspaceRoot, 'w.md'), '# W\n\n![a](./q.png)\n\n![b](./q.png)\n');
  await openWorkspaceFile(window, ['w.md']);
  const pm = window.locator('main .milkdown .ProseMirror');
  const widths = () =>
    pm.locator('.co-md-image img').evaluateAll((els) => els.map((el) => (el as HTMLImageElement).naturalWidth));
  for (const [mode, w] of [
    [EDITOR_MODE_PREVIEW, 2],
    [EDITOR_MODE_EDIT, 3],
  ] as const) {
    await editorModeButton(window, mode).click();
    await expect.poll(widths, { timeout: 10_000 }).toEqual([w - 1, w - 1]);
    writeFileSync(png, makePng(w, w));
    await expect.poll(widths, { timeout: 5_000 }).toEqual([w, w]);
    rmSync(png);
    await expect(pm.locator('.co-md-image img')).toHaveCount(0, { timeout: 5_000 });
    await expect(pm.locator('.co-md-image [role="img"]')).toHaveCount(2);
    writeFileSync(png, makePng(w, w));
    await expect.poll(widths, { timeout: 5_000 }).toEqual([w, w]);
  }
});

// 第 297 轮 A1 复审:图片是符号链接(link.png -> assets/q.png)时 watcher 报的是目标的目录项,此前只按链接路径匹配 → 替换目标不刷新
//(同 useExternalFileSync 对 symlink tab 按 realPath 匹配)
test('Markdown 图片是符号链接:替换链接目标 → 预览原地刷新', async ({ window, workspaceRoot }) => {
  test.skip(process.platform === 'win32', 'Windows 建符号链接需管理员权限');
  mkdirSync(path.join(workspaceRoot, 'assets'));
  const target = path.join(workspaceRoot, 'assets', 'q.png');
  writeFileSync(target, makePng(1, 1));
  symlinkSync(path.join('assets', 'q.png'), path.join(workspaceRoot, 'link.png'));
  writeFileSync(path.join(workspaceRoot, 'l.md'), '# L\n\n![a](./link.png)\n');
  await openWorkspaceFile(window, ['l.md']);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  const img = window.locator('main .milkdown .ProseMirror .co-md-image img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(1);
  writeFileSync(target, makePng(4, 4));
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 5_000 }).toBe(4);
});

// 第 314 轮 B:经符号链接打开的位图 tab(link.png -> real.png)。此前位图读盘只 stat、不带 realPath,watcher 报的是目标的目录项 →
// 外部覆盖目标仍显示旧图旧尺寸,删除目标不标「已删除」(文本 tab 经 fs:read-file 带 realPath,正常)。
const DELETED = /[(（](Deleted|已删除|삭제됨)[)）]/;
for (const [label, targetRel] of [
  ['同目录目标', 'real.png'],
  ['子目录目标', path.join('assets', 'real.png')],
] as const) {
  test(`位图 tab 经符号链接打开(${label}):外部覆盖目标 → 刷新尺寸;删除目标 → 标记已删除`, async ({ window, workspaceRoot }) => {
    test.skip(process.platform === 'win32', 'Windows 建符号链接需管理员权限');
    const target = path.join(workspaceRoot, targetRel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, makePng(2, 2));
    symlinkSync(targetRel, path.join(workspaceRoot, 'link.png'));
    await openWorkspaceFile(window, ['link.png']);
    const img = window.getByRole('img', { name: /^link\.png/ }).locator('img');
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(2);
    await window.waitForTimeout(500); // watcher 落定

    writeFileSync(target, makePng(6, 6));
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 5_000 }).toBe(6);
    await expect(window.getByText(/6x6 · /)).toBeVisible();

    rmSync(target);
    await expect(editorTab(window, /^link\.png/)).toContainText(DELETED, { timeout: 5_000 });
  });
}

// 回归:Tailwind preflight 的 img { display: block } 让徽章行上下堆叠、正文行内图标截断句子;选中图片(选中类在外层 span 上)无可见标记。
test('Markdown 图片行内显示(徽章同一行、正文图标不断句,独占一段的大图不超宽);选中图片有主色外框(高对比画在外侧)', async ({
  window,
  workspaceRoot,
}) => {
  writeFileSync(path.join(workspaceRoot, 'b.png'), makePng(40, 16));
  writeFileSync(path.join(workspaceRoot, 'big.png'), makePng(3000, 20));
  writeFileSync(
    path.join(workspaceRoot, 'badges.md'),
    '# Badges\n\n![b1](b.png) ![b2](b.png) ![b3](b.png)\n\nText with icon ![i](b.png) inline here.\n\n![big](big.png)\n',
  );
  await openWorkspaceFile(window, ['badges.md']);
  const pm = window.locator('main .milkdown .ProseMirror');
  const box = (alt: string) => pm.locator(`.co-md-image img[alt="${alt}"]`).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  for (const mode of [EDITOR_MODE_PREVIEW, EDITOR_MODE_EDIT]) {
    await editorModeButton(window, mode).click();
    for (const alt of ['b1', 'b2', 'b3', 'i', 'big']) {
      await expect(pm.locator(`.co-md-image img[alt="${alt}"]`)).toHaveAttribute('src', /^data:image\/png/, { timeout: 10_000 });
    }
    const [b1, b2, b3] = [await box('b1'), await box('b2'), await box('b3')];
    expect(b2.top).toBe(b1.top);
    expect(b3.top).toBe(b1.top);
    expect(b2.left).toBeGreaterThan(b1.right - 1);
    // 行内图标与前后文字在同一行:前后两段文字与图标的矩形纵向有公共区间
    const para = pm.locator('p', { hasText: 'Text with icon' });
    const band = await para.evaluate((p) => {
      const rects = [...p.childNodes].flatMap((n) => {
        if (n.nodeType === Node.TEXT_NODE) {
          const r = p.ownerDocument.createRange();
          r.selectNodeContents(n);
          return [...r.getClientRects()];
        }
        const img = (n as Element).querySelector?.('img');
        return img ? [img.getBoundingClientRect()] : [];
      });
      return { count: rects.length, top: Math.max(...rects.map((r) => r.top)), bottom: Math.min(...rects.map((r) => r.bottom)) };
    });
    expect(band.count).toBe(3);
    expect(band.top).toBeLessThan(band.bottom);
    expect(await pm.locator('.co-md-image img[alt="i"]').evaluate((el) => getComputedStyle(el).display)).toBe('inline');
    // 独占一段的宽图:不超出正文宽度
    const big = await box('big');
    const pmBox = await pm.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    expect(big.width).toBeLessThanOrEqual(pmBox.width);
    expect(big.width).toBeLessThan(3000);
  }

  // 编辑模式点击图片 → 节点选中:图片画 2px 主色外框,外层 span 无底色
  const b2 = pm.locator('.co-md-image img[alt="b2"]');
  await b2.click();
  await expect(pm.locator('.co-md-image.ProseMirror-selectednode img[alt="b2"]')).toHaveCount(1);
  const sel = () =>
    b2.evaluate((img) => {
      const s = getComputedStyle(img);
      return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, span: getComputedStyle(img.parentElement!).backgroundColor };
    });
  expect(await sel()).toEqual({ style: 'solid', width: '2px', offset: '0px', span: 'rgba(0, 0, 0, 0)' });
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'hcDark'));
  await expect.poll(() => window.evaluate(() => document.documentElement.classList.contains('hc-black'))).toBe(true);
  await expect.poll(sel).toMatchObject({ style: 'solid', width: '2px', offset: '2px' });
});

test('工作区外的 md(经链接打开):同目录图片显示;目录外图片仍不加载', async ({ window, workspaceRoot }) => {
  const outside = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-outdoc-'));
  const other = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-other-'));
  try {
    writeFileSync(path.join(outside, 'o.png'), makePng(32, 24));
    writeFileSync(path.join(other, 'x.png'), makePng(8, 8));
    const outDoc = path.join(outside, 'outside.md');
    writeFileSync(outDoc, `# Outside\n\n![o](./o.png)\n\n![x](${path.join(other, 'x.png')})\n`);
    // `/` 开头的链接相对工作区文件夹(VSCode 同,见 markdown-link-resolve)→ 用相对路径链到工作区外
    const rel = path.relative(workspaceRoot, outDoc).split(path.sep).join('/');
    writeFileSync(path.join(workspaceRoot, 'linkout.md'), `# L\n\n[outside](${rel})\n`);
    await openWorkspaceFile(window, ['linkout.md']);
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await window.locator('main .milkdown .ProseMirror a', { hasText: 'outside' }).click();
    await expect(window.locator('header').first()).toContainText('outside.md', { timeout: 10_000 });
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    const pm = window.locator('main .milkdown .ProseMirror');
    const o = pm.locator('.co-md-image img[alt="o"]');
    await expect(o).toHaveAttribute('src', /^data:image\/png;base64,/, { timeout: 10_000 });
    await expect.poll(() => o.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(32);
    await expect(pm.locator('.co-md-image img[alt="x"]')).toHaveCount(0);
    await expect(pm.locator('.co-md-image [role="img"]', { hasText: 'x' })).toBeVisible();
    await window.screenshot({ path: test.info().outputPath('md-outside.png') });
  } finally {
    rmSync(outside, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test('图片预览缩放:单击放大(像素化)/ ⌥单击缩小 / ⌘滚轮 / 0 回适应,角落显示比例', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'z.png'), makePng(64, 48));
  await openWorkspaceFile(window, ['z.png']);
  const viewer = window.locator('[data-image-viewer]');
  const img = viewer.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);
  const info = window.getByText(/64x48 · /);
  await expect(info).toContainText(/整个图像|Whole Image|전체 이미지/);
  await expect(viewer).toHaveCSS('cursor', 'zoom-in');

  // 焦点不在视图里时首击只激活不缩放(见下一个用例);这里先聚焦视图
  await viewer.focus();
  await img.click(); // 小图适应 = 100% → 下一档 150%
  await expect(info).toContainText('150%');
  await expect(img).toHaveCSS('width', '96px');
  await expect(img).toHaveCSS('image-rendering', 'pixelated');
  await img.click({ modifiers: ['Alt'] });
  await expect(info).toContainText('100%');

  const box = (await viewer.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window.keyboard.down('Control');
  await window.mouse.wheel(0, -100);
  await window.keyboard.up('Control');
  await expect(info).toContainText(/10[78]%/);

  for (let i = 0; i < 6; i++) await viewer.press('+'); // 150 200 300 500 700 1000
  await expect(info).toContainText('1000%');
  await window.screenshot({ path: test.info().outputPath('img-zoom.png') });
  await viewer.press('0');
  await expect(info).toContainText(/整个图像|Whole Image|전체 이미지/);
});

// 第 342 轮:Chromium 把 SVG 固有尺寸取整,极细 SVG 的短边报成 0 —— 细横条按 = 放大后高 0px 消失,细竖条完全不能缩放。
// VSCode imageViewer getLargerDimension:只按较长一边设尺寸,另一边按宽高比。
test('极细 SVG:细横条放大后高仍 > 0;细竖条单击 / + 能缩放', async ({ window, workspaceRoot }) => {
  const thinSvg = (w: string, h: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="red"/></svg>`;
  writeFileSync(path.join(workspaceRoot, 'h.svg'), thinSvg('2000', '0.4'));
  writeFileSync(path.join(workspaceRoot, 'v.svg'), thinSvg('0.4', '2000'));
  const viewer = window.locator('[data-image-viewer]');
  const img = viewer.locator('img');
  const size = () => img.evaluate((el) => ({ w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }));

  await openWorkspaceFile(window, ['h.svg']);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(2000);
  const hInfo = window.getByText(/2000x0 · /);
  await expect(hInfo).toContainText(/整个图像|Whole Image|전체 이미지/);
  await viewer.focus();
  await viewer.press('=');
  await expect(hInfo).toContainText('%');
  await expect.poll(async () => (await size()).h).toBeGreaterThan(0);
  const before = (await size()).w;
  await viewer.press('=');
  await expect.poll(async () => (await size()).w).toBeGreaterThan(before);
  expect((await size()).h).toBeGreaterThan(0);

  await openWorkspaceFile(window, ['v.svg']);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalHeight), { timeout: 10_000 }).toBe(2000);
  const vInfo = window.getByText(/0x2000 · /);
  await expect(vInfo).toContainText(/整个图像|Whole Image|전체 이미지/);
  await viewer.focus();
  const fitH = (await size()).h;
  await viewer.press('+');
  await expect(vInfo).toContainText('%');
  await expect.poll(async () => (await size()).h).toBeGreaterThan(fitH);
  expect((await size()).w).toBeGreaterThan(0);
  const zoomed = await vInfo.textContent();
  await viewer.click();
  await expect.poll(() => vInfo.textContent()).not.toBe(zoomed);
  await window.screenshot({ path: test.info().outputPath('thin-svg.png') });
});

// 第 232 轮:⌘0 在图片视图里回适应(还 preventDefault),全局 ⌘0「聚焦侧栏」照常 → 缩放变了、焦点又跳到资源管理器。
// VSCode 图片预览不绑 ⌘0:只移焦点,比例不变。
test('图片视图按 ⌘0 只把焦点移到资源管理器,比例不变;无修饰 0 回适应', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'z.png'), makePng(64, 48));
  await openWorkspaceFile(window, ['z.png']);
  const viewer = window.locator('[data-image-viewer]');
  const img = viewer.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);
  const info = window.getByText(/64x48 · /);
  await viewer.focus();
  await viewer.press('+');
  await expect(info).toContainText('150%');
  await window.keyboard.press('ControlOrMeta+0');
  await expect(viewer).not.toBeFocused();
  await expect(window.getByRole('treeitem', { name: /z\.png/ })).toBeFocused();
  await expect(info).toContainText('150%');
  await viewer.focus();
  await viewer.press('0');
  await expect(info).toContainText(/整个图像|Whole Image|전체 이미지/);
});

// 第 232 轮:拆分 / 移到别的组后缩放与滚动丢失(只转交 CodeMirror 状态)。VSCode 拆分 / 移动带视图状态。
test.describe('图片拆分 / 移到下一组:目标组保持比例与滚动', () => {
  const groups = (window: Page) => window.locator('[data-editor-panel-root]');

  /** 组里已打开的 400x300 big.png 放到 300% 并滚到 (100, 80)。 */
  async function zoomAndScroll(group: Locator): Promise<void> {
    const viewer = group.locator('[data-image-viewer]');
    await expect.poll(() => viewer.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(400);
    await viewer.focus();
    const info = group.getByText(/400x300 · /);
    for (let i = 0; i < 20 && !/ 300%/.test((await info.textContent()) ?? ''); i++) await viewer.press('+');
    await expect(info).toContainText(' 300%');
    await viewer.evaluate((el) => {
      el.scrollLeft = 100;
      el.scrollTop = 80;
      // scroll 事件随下一帧派发;测试窗口被遮挡时可能迟迟不出帧(实测约半数整文件运行在移动前仍未派发,存下的是放大时的居中位置),
      // 这里同步补发一次,让视图立即记下滚动位置(用户滚动时早已出帧)
      el.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => viewer.evaluate((el) => [el.scrollLeft, el.scrollTop])).toEqual([100, 80]);
  }

  async function expectKept(group: Locator): Promise<void> {
    const viewer = group.locator('[data-image-viewer]');
    await expect(group.getByText(/400x300 · /)).toContainText(' 300%', { timeout: 10_000 });
    await expect.poll(() => viewer.evaluate((el) => [el.scrollLeft, el.scrollTop])).toEqual([100, 80]);
  }

  test('⌘\\ 拆分:新组从源组的比例与滚动起步', async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'big.png'), makePng(400, 300));
    await openWorkspaceFile(window, ['big.png']);
    await zoomAndScroll(groups(window).nth(0));
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(groups(window)).toHaveCount(2, { timeout: 10_000 });
    await expectKept(groups(window).nth(1));
  });

  test('移到下一组:目标组接过比例与滚动', async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'big.png'), makePng(400, 300));
    writeFileSync(path.join(workspaceRoot, 't.txt'), 'text\n');
    await openWorkspaceFile(window, ['t.txt']);
    await window.locator('.cm-content').click();
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(groups(window)).toHaveCount(2, { timeout: 10_000 });
    await window.keyboard.press('ControlOrMeta+1');
    await openWorkspaceFile(window, ['big.png']);
    await expect(groups(window).nth(0).locator('[data-image-viewer]')).toBeVisible({ timeout: 10_000 });
    await zoomAndScroll(groups(window).nth(0));
    await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorToNextGroup'));
    await expect(groups(window).nth(1).locator('[data-image-viewer]')).toBeVisible({ timeout: 10_000 });
    await expectKept(groups(window).nth(1));
  });

  // 第 233 轮:新组取用了源组的状态却没记成自己的(初始比例不写、滚动 (0,0) 不触发 scroll)→ 源组回适应后,新组切走切回也变成适应。
  test('小图拆分后源组回适应:新组切走切回仍是自己的 300%', async ({ window, workspaceRoot }) => {
    writeFileSync(path.join(workspaceRoot, 'z.png'), makePng(64, 48));
    writeFileSync(path.join(workspaceRoot, 't.txt'), 'text\n');
    await openWorkspaceFile(window, ['z.png']);
    const g1 = groups(window).nth(0);
    const viewer1 = g1.locator('[data-image-viewer]');
    await expect.poll(() => viewer1.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);
    await viewer1.focus();
    for (let i = 0; i < 3; i++) await viewer1.press('+'); // 100 → 150 200 300(小图不出滚动条)
    await expect(g1.getByText(/64x48 · /)).toContainText(' 300%');
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(groups(window)).toHaveCount(2, { timeout: 10_000 });
    const g2 = groups(window).nth(1);
    await expect(g2.getByText(/64x48 · /)).toContainText(' 300%', { timeout: 10_000 });
    // 组 1 回适应
    await viewer1.focus();
    await viewer1.press('0');
    await expect(g1.getByText(/64x48 · /)).toContainText(/整个图像|Whole Image|전체 이미지/);
    // 组 2:z.png 转常驻(双击 tab),打开 t.txt 切走再点回 z.png
    const z2 = g2.getByRole('tab').filter({ hasText: 'z.png' });
    await z2.dblclick();
    await g2.locator('[data-image-viewer]').focus();
    await openWorkspaceFile(window, ['t.txt']);
    await expect(g2.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
    await expect(z2).toHaveCount(1);
    await z2.click();
    await expect(g2.getByText(/64x48 · /)).toContainText(' 300%', { timeout: 10_000 });
  });
});

test('焦点不在图片视图时,第一下点击只激活(聚焦)不缩放,再点才放大(VSCode imagePreview)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'z.png'), makePng(64, 48));
  await openWorkspaceFile(window, ['z.png']);
  const viewer = window.locator('[data-image-viewer]');
  const img = viewer.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);
  const info = window.getByText(/64x48 · /);
  // 焦点移到资源管理器
  await window.getByRole('treeitem', { name: /z\.png/ }).click();
  await expect(viewer).not.toBeFocused();
  await img.click();
  await expect(viewer).toBeFocused();
  await expect(info).toContainText(/整个图像|Whole Image|전체 이미지/);
  await img.click();
  await expect(info).toContainText('150%');
});

// 回归:编辑器组移到新窗口后,子窗里按住 ⌥ 光标仍是 zoom-in(监听挂在主窗 window 上,子窗按键收不到)。
test('图片在 popout 子窗里按住 ⌥ → 光标换缩小镜,松开复原', async ({ electronApp, window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'z.png'), makePng(64, 48));
  await openWorkspaceFile(window, ['z.png']);
  await expect
    .poll(() => window.locator('[data-image-viewer] img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 })
    .toBe(64);

  const before = electronApp.windows().length;
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => electronApp.windows().length, { timeout: 10_000 }).toBe(before + 1);
  const popout = electronApp.windows().find((w) => w !== window)!;
  const viewer = popout.locator('[data-image-viewer]');
  await expect(viewer.locator('img')).toBeVisible({ timeout: 10_000 });
  await expect(viewer).toHaveCSS('cursor', 'zoom-in');

  await viewer.hover();
  await popout.keyboard.down('Alt');
  await expect(viewer).toHaveCSS('cursor', 'zoom-out');
  await popout.keyboard.up('Alt');
  await expect(viewer).toHaveCSS('cursor', 'zoom-in');
});

/** 保存对话框桩:依次返回 picks 里的路径(同 editor-save-as.spec)。 */
async function stubSaveDialog(app: ElectronApplication, picks: readonly string[]): Promise<void> {
  await app.evaluate(({ dialog }, picks) => {
    const queue = [...picks];
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: queue.shift() ?? '' })) as typeof dialog.showSaveDialog;
  }, picks);
}

/** 资源管理器右键 → 重命名为 to。 */
async function renameInTree(window: Page, from: string, to: string): Promise<void> {
  await window.getByRole('treeitem', { name: new RegExp(`^${from.replace('.', '\\.')}$`) }).click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_RENAME }).click();
  const input = window.locator('input:focus');
  await input.press('ControlOrMeta+KeyA');
  await input.fill(to);
  await input.press('Enter');
  await expect(window.locator('header').first()).toContainText(to, { timeout: 5_000 });
}

// 第 165 轮:另存为把图片 tab 的内容(stat 指纹 mtime:size:ino)当文件内容写出 —— 已有图片被覆盖成 33 字节文本。
// VSCode saveMediaFileAs:按字节复制原文件(覆盖已确认的目标),之后打开目标。
test('图片 tab ⇧⌘S 另存为:新路径与已有图片都按字节复制原文件,tab 换到目标', async ({ electronApp, window, workspaceRoot }) => {
  const png = makePng(64, 48);
  writeFileSync(path.join(workspaceRoot, 'q.png'), png);
  const other = path.join(workspaceRoot, 'other.png');
  writeFileSync(other, makePng(8, 8));
  const fresh = path.join(workspaceRoot, 'fresh.png');
  await stubSaveDialog(electronApp, [other, fresh]);
  await openWorkspaceFile(window, ['q.png']);
  const viewer = window.locator('[data-image-viewer]');
  await expect.poll(() => viewer.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);

  await viewer.focus();
  await window.keyboard.press('ControlOrMeta+Shift+S');
  await expect.poll(async () => (await readFile(other)).equals(png), { timeout: 10_000 }).toBe(true);
  await expect(editorTab(window, /^other\.png/)).toBeVisible();
  await expect(window.getByRole('img', { name: /^other\.png/ })).toBeVisible();

  await window.locator('[data-image-viewer]').focus();
  await window.keyboard.press('ControlOrMeta+Shift+S');
  await expect.poll(() => (existsSync(fresh) ? readFile(fresh).then((b) => b.equals(png)) : false), { timeout: 10_000 }).toBe(true);
  await expect(editorTab(window, /^fresh\.png/)).toBeVisible();
  expect((await readFile(path.join(workspaceRoot, 'q.png'))).equals(png)).toBe(true);
});

// 第 166 轮:只读的已有目标此前「拒绝访问」(VSCode 覆盖先删目标再复制);另存为 .txt(二进制)此前显示「拒绝访问」;另存到有未保存
// 修改的已开 tab 此前把那个 tab 直接关掉、修改丢失(VSCode 复制只改磁盘,目标的脏模型不被替换)。
test('图片 tab 另存为:只读目标先删再复制;到 .txt 显示二进制提示;到有未保存修改的已开 tab → 修改保留', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  const png = makePng(32, 32);
  writeFileSync(path.join(workspaceRoot, 'q.png'), png);
  const ro = path.join(workspaceRoot, 'ro.png');
  writeFileSync(ro, makePng(8, 8));
  chmodSync(ro, 0o444);
  const bin = path.join(workspaceRoot, 'bin.txt');
  const d = path.join(workspaceRoot, 'd.txt');
  writeFileSync(d, 'disk\n');
  await stubSaveDialog(electronApp, [ro, bin, d]);

  await openWorkspaceFile(window, ['d.txt']);
  const cm = window.locator('main .cm-content');
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('unsaved-edit');

  const viewer = window.locator('[data-image-viewer]');
  const saveAsFromImage = async (): Promise<void> => {
    await expect.poll(() => viewer.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(32);
    await viewer.focus();
    await window.keyboard.press('ControlOrMeta+Shift+S');
  };
  await openWorkspaceFile(window, ['q.png']);
  await saveAsFromImage();
  // 删目标与再复制之间轮询可能读到不存在(ENOENT 会直接让 poll 失败),按「还没好」处理
  await expect.poll(() => (existsSync(ro) ? readFile(ro).then((b) => b.equals(png), () => false) : false), { timeout: 10_000 }).toBe(true);
  await expect(window.getByRole('img', { name: /^ro\.png/ })).toBeVisible();

  await saveAsFromImage();
  await expect.poll(() => (existsSync(bin) ? readFile(bin).then((b) => b.equals(png)) : false), { timeout: 10_000 }).toBe(true);
  await expect(editorTab(window, /^bin\.txt/)).toBeVisible();
  await expect(viewer).toContainText(BINARY_MESSAGE, { timeout: 10_000 });
  await expect(viewer).not.toContainText(DENIED);
  await expect(cm).toHaveCount(0);

  await openWorkspaceFile(window, ['q.png']);
  await saveAsFromImage();
  await expect.poll(async () => (await readFile(d)).equals(png), { timeout: 10_000 }).toBe(true);
  await expect(editorTab(window, /^d\.txt/)).toBeVisible();
  await expect(cm).toContainText('unsaved-edit', { timeout: 10_000 });
  await expect(viewer).toHaveCount(0);

  // 第 167 轮:磁盘现在是二进制,⌘S 读盘比对按文本解不了码 → 此前直接报读错误、不弹确认,永远存不了。按「磁盘已变」确认,覆盖写入文本。
  await cm.click();
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(覆盖|Overwrite|덮어쓰기)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => readFile(d, 'utf8'), { timeout: 10_000 }).toBe('disk\nunsaved-edit');
});

// 第 165 轮:改名改变查看器类型。此前图片 tab 改成 .txt 把指纹当可编辑文本显示;脏文本 tab 改成 .png 显示加载出错、改动存不了。
test('改名改变查看器类型:干净 tab 按新路径重新读盘;脏文本 tab 改成 .png 仍是文本编辑器,⌘S 写文本', async ({
  window,
  workspaceRoot,
}) => {
  // 位图 → .txt,内容是二进制:显示「二进制 / 非 UTF-8,无法在文本编辑器中打开」(第 166 轮,此前「拒绝访问」),不出现可编辑的指纹文本
  writeFileSync(path.join(workspaceRoot, 'q.png'), makePng(16, 16));
  await openWorkspaceFile(window, ['q.png']);
  await expect(window.locator('[data-image-viewer]')).toBeVisible({ timeout: 10_000 });
  await renameInTree(window, 'q.png', 'q.txt');
  await expect(window.locator('[data-image-viewer]')).toContainText(BINARY_MESSAGE, { timeout: 10_000 });
  await expect(window.locator('[data-image-viewer]')).not.toContainText(DENIED);
  await expect(window.locator('[data-image-viewer] img')).toHaveCount(0);
  await expect(window.locator('main .cm-content')).toHaveCount(0);

  // 「图片」里其实是文本 → 改成 .txt 按文本读盘显示
  writeFileSync(path.join(workspaceRoot, 't.png'), 'hello plain text\n');
  await openWorkspaceFile(window, ['t.png']);
  await expect(window.locator('[data-image-viewer]')).toBeVisible({ timeout: 10_000 });
  await renameInTree(window, 't.png', 't.txt');
  await expect(window.locator('main .cm-content')).toContainText('hello plain text', { timeout: 10_000 });

  // 脏文本 tab → .png:留在文本编辑器,⌘S 写文本
  const n = path.join(workspaceRoot, 'n.txt');
  writeFileSync(n, 'note\n');
  await openWorkspaceFile(window, ['n.txt']);
  const cm = window.locator('main .cm-content');
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('dirty-edit');
  await renameInTree(window, 'n.txt', 'n.png');
  await expect(cm).toContainText('dirty-edit');
  await expect(window.locator('[data-image-viewer]')).toHaveCount(0);
  await cm.click();
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(path.join(workspaceRoot, 'n.png'), 'utf8'), { timeout: 10_000 }).toBe('note\ndirty-edit');
});

// 第 165 轮:外部修改后重新读图此前整个重挂 —— 焦点掉到 body、键盘缩放失效,并短暂闪「加载中」。VSCode _reloadImage 复用视图。
test('外部修改图片 → 原地换图:焦点留在视图、比例保留、键盘缩放照常,不闪「加载中」', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'z.png');
  writeFileSync(file, makePng(64, 48));
  await openWorkspaceFile(window, ['z.png']);
  const viewer = window.locator('[data-image-viewer]');
  await expect.poll(() => viewer.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 10_000 }).toBe(64);
  await viewer.focus();
  await viewer.press('+');
  const info = window.locator('[data-image-viewer] + div');
  await expect(info).toContainText('150%');
  // 记下视图内出现过的「加载中」
  await viewer.evaluate((el) => {
    const w = window as unknown as { __sawLoading: boolean };
    w.__sawLoading = false;
    new MutationObserver(() => {
      if (/^(Loading|加载中|로딩 중)$/.test(el.textContent?.trim() ?? '')) w.__sawLoading = true;
    }).observe(el, { childList: true, subtree: true, characterData: true });
  });

  writeFileSync(file, makePng(32, 24));
  await expect(info).toContainText('32x24', { timeout: 10_000 });
  await expect(info).toContainText('150%');
  expect(await viewer.evaluate((el) => el.ownerDocument.activeElement === el)).toBe(true);
  expect(await window.evaluate(() => (window as unknown as { __sawLoading: boolean }).__sawLoading)).toBe(false);
  await window.keyboard.press('+');
  await expect(info).toContainText('200%');
});
