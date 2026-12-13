// @vitest-environment jsdom
// 真实 Crepe(不 mock):盘符路径 / co: / vscode: 链接的地址在 Edit 里显示、往返、确认编辑后都不被清空。
// 回归:@milkdown/preset-commonmark ≥7.22 的 sanitizeLinkHref 只放行 http/https/mailto/tel/ftp,
// 把 `C:` 当 scheme → 盘符路径与自定义 scheme 的 DOM href 为空(点击 / 复制失效),链接气泡不改内容
// 直接确认会把 mark 的 href 换成 "" → 保存成 `[x]()`。修复 = renderer 构建 / dev / vitest(milkdown-patched project)都经过
// scripts/vite-milkdown-link-href.ts 的补丁。见同目录 README。
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { patchLinkTooltipConfirm, patchSanitizeLinkHref } from '../../../scripts/vite-milkdown-link-href';
import { resolveLink } from '../../panels/Editor/link-resolve';

const ROOT = path.resolve(__dirname, '../../..');

const editors: Crepe[] = [];

async function open(markdown: string): Promise<{ crepe: Crepe; root: HTMLElement }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: false },
  });
  editors.push(crepe);
  await crepe.create();
  return { crepe, root };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

interface LinkMark { type: { name: string }; attrs: { href: string } }
interface PmView {
  state: { doc: { descendants: (f: (node: { isText: boolean; marks: LinkMark[]; nodeSize: number }, pos: number) => void) => void } };
}

/** 打开第一个链接的编辑气泡,不改内容直接回车确认(用户「看一眼地址再回车」);给 `next` 则先改成它再确认。 */
async function confirmFirstLinkUnchanged(crepe: Crepe, root: HTMLElement, next?: string): Promise<void> {
  const ctx = crepe.editor.ctx;
  const view = ctx.get<PmView, 'editorView'>('editorView');
  let hit: { mark: LinkMark; from: number; to: number } | null = null;
  view.state.doc.descendants((node, pos) => {
    const mark = node.isText ? node.marks.find((m) => m.type.name === 'link') : undefined;
    if (mark && !hit) hit = { mark, from: pos, to: pos + node.nodeSize };
  });
  expect(hit, '文档里没有链接').not.toBeNull();
  const { mark, from, to } = hit!;
  ctx.get<{ editLink: (m: LinkMark, f: number, t: number) => void }, 'linkTooltipAPICtx'>('linkTooltipAPICtx')
    .editLink(mark, from, to);
  await Promise.resolve();
  const input = (root.ownerDocument.querySelector('.milkdown-link-edit input') as HTMLInputElement | null);
  expect(input, '链接编辑气泡未出现').not.toBeNull();
  expect(input!.value).toBe(mark.attrs.href);
  if (next !== undefined) {
    input!.value = next;
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  }
  input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

const CASES = [
  ['盘符路径', '[x](C:/proj/a.md)', 'C:/proj/a.md'],
  ['co: scheme', '[y](co://open?x)', 'co://open?x'],
  ['vscode: scheme', '[z](vscode://file/a)', 'vscode://file/a'],
  ['其它自定义 scheme', '[o](obsidian://open?vault=v)', 'obsidian://open?vault=v'],
] as const;

describe('Markdown 链接地址在 Milkdown 里不被清空', () => {
  describe.each(CASES)('%s', (_name, markdown, href) => {
    it('解析 → 序列化不变,渲染出的 <a> 带原地址', async () => {
      const { crepe, root } = await open(`${markdown}\n`);
      expect.soft(crepe.getMarkdown().trim()).toBe(markdown);
      expect.soft(root.querySelector('.ProseMirror a')?.getAttribute('href')).toBe(href);
    });

    it('打开链接编辑气泡不改内容直接确认,保存的地址不变', async () => {
      const { crepe, root } = await open(`${markdown}\n`);
      await confirmFirstLinkUnchanged(crepe, root);
      expect(crepe.getMarkdown().trim()).toBe(markdown);
    });
  });

  it('盘符绝对路径链接的地址点击可解析为文件', async () => {
    const { root } = await open('[x](C:/proj/a.md)\n');
    const href = root.querySelector('.ProseMirror a')?.getAttribute('href') ?? '';
    expect(resolveLink(href, 'C:/proj/cur.md')).toEqual({ kind: 'file', absPath: 'C:/proj/a.md' });
  });

  it('javascript: 链接仍被拦:渲染出的 <a> 不带该地址', async () => {
    const { root } = await open('[bad](javascript:alert(1))\n');
    const a = root.querySelector('.ProseMirror a');
    expect(a?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
  });
});

// 危险 scheme 只在 DOM 里清空(<a href> 为空,不可被直接导航);文档模型里的地址是用户文件内容,
// 确认编辑不改内容时必须原样保留,不能保存成 `[x]()`(与盘符 / 自定义 scheme 同类的数据丢失)。
const DANGEROUS = [
  ['file:', '[f](file:///tmp/a.md)', 'file:///tmp/a.md'],
  ['data:', '[d](data:text/plain,hi)', 'data:text/plain,hi'],
] as const;

describe('危险 scheme 链接:DOM 中清空,确认编辑不丢地址', () => {
  describe.each(DANGEROUS)('%s', (_name, markdown, href) => {
    it('渲染出的 <a> 不带该地址,但解析 → 序列化不变', async () => {
      const { crepe, root } = await open(`${markdown}\n`);
      expect.soft(crepe.getMarkdown().trim()).toBe(markdown);
      expect.soft(root.querySelector('.ProseMirror a')?.getAttribute('href') ?? '').not.toContain(href);
    });

    it('打开链接编辑气泡不改内容直接确认,保存的地址不变', async () => {
      const { crepe, root } = await open(`${markdown}\n`);
      await confirmFirstLinkUnchanged(crepe, root);
      expect(crepe.getMarkdown().trim()).toBe(markdown);
    });
  });

  it('在气泡里把地址改成另一个 file: 地址,保存的是用户输入的地址(不被抹成空)', async () => {
    const { crepe, root } = await open('[f](https://e.com)\n');
    await confirmFirstLinkUnchanged(crepe, root, 'file:///tmp/b.md');
    expect(crepe.getMarkdown().trim()).toBe('[f](file:///tmp/b.md)');
    expect(root.querySelector('.ProseMirror a')?.getAttribute('href') ?? '').not.toContain('file:');
  });
});

// 第 324 轮 B1:确认空地址(trim 后为空)= 去掉链接 / 不加链接(Typora / Obsidian / Notion / tiptap),不写出 `[x]()`。
describe('链接气泡确认空地址', () => {
  it.each([
    ['清空', ''],
    ['只剩空白', '   '],
  ])('已有链接的地址%s后回车:去掉链接、文字保留', async (_name, next) => {
    const { crepe, root } = await open('see [lnk](https://u.com) and plainword here\n');
    await confirmFirstLinkUnchanged(crepe, root, next);
    expect(crepe.getMarkdown().trim()).toBe('see lnk and plainword here');
  });

  it('原本就是空地址的链接 `[x]()` 不改内容回车:同样去掉链接', async () => {
    const { crepe, root } = await open('see [lnk]() here\n');
    await confirmFirstLinkUnchanged(crepe, root);
    expect(crepe.getMarkdown().trim()).toBe('see lnk here');
  });

  it('选中普通文字打开链接气泡、不填地址直接回车:不加链接(同无选区时的取消)', async () => {
    const { crepe, root } = await open('see plainword here\n');
    const ctx = crepe.editor.ctx;
    const view = ctx.get<PmView & { dispatch: unknown }, 'editorView'>('editorView');
    let from = -1;
    view.state.doc.descendants((node, pos) => {
      const text = (node as { text?: string }).text;
      if (node.isText && from < 0 && text?.includes('here')) from = pos + text.indexOf('here');
    });
    ctx.get<{ addLink: (f: number, t: number) => void }, 'linkTooltipAPICtx'>('linkTooltipAPICtx').addLink(from, from + 4);
    await Promise.resolve();
    const input = root.ownerDocument.querySelector('.milkdown-link-edit input') as HTMLInputElement | null;
    expect(input, '链接编辑气泡未出现').not.toBeNull();
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(crepe.getMarkdown().trim()).toBe('see plainword here');
  });
});

describe('补丁本身', () => {
  // pnpm 布局:crepe → kit → preset-commonmark 都是同级 node_modules/@milkdown 下的符号链接
  const sibling = (dir: string, name: string): string => realpathSync(path.join(realpathSync(dir), '..', name));
  const kit = sibling(path.join(ROOT, 'node_modules/@milkdown/crepe'), 'kit');
  const file = path.join(sibling(kit, 'preset-commonmark'), 'lib/index.js');
  const load = (code: string): ((href: string) => string) => {
    // 7.23.1 起产物的模块分段注释是 `// src/mark/…`(此前 `//#region src/mark/…` … `//#endregion`)
    const start = code.indexOf('// src/mark/sanitize-href.ts');
    const end = code.indexOf('\n// src/', start + 1);
    return new Function(`${code.slice(start, end)}; return sanitizeLinkHref;`)() as (href: string) => string;
  };

  it('上游产物仍会清空盘符路径与 co: / vscode:(上游若已修,删补丁)', () => {
    const sanitize = load(readFileSync(file, 'utf-8'));
    expect(sanitize('C:/proj/a.md')).toBe('');
    expect(sanitize('co://open?x')).toBe('');
  });

  it('补丁后:只清空危险 scheme(javascript: / data: / vbscript: / file:),盘符路径与任意自定义 scheme 原样保留', () => {
    const sanitize = load(patchSanitizeLinkHref(readFileSync(file, 'utf-8')));
    for (const ok of ['C:/proj/a.md', 'c:\\proj\\a.md', 'co://open?x', 'VSCODE://file/a', 'obsidian://open?v=1', 'zotero://select/x', 'https://e.com', './a.md']) {
      expect(sanitize(ok)).toBe(ok);
    }
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:x', 'java\tscript:x', ' javascript:x', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd']) {
      expect(sanitize(bad), bad).toBe('');
    }
  });

  it('锚点对不上(上游改了实现)时直接报错,不静默放过', () => {
    expect(() => patchSanitizeLinkHref('var unrelated=1;')).toThrow(/preset-commonmark/);
    expect(() => patchLinkTooltipConfirm('var unrelated=1;')).toThrow(/components/);
  });

  it('链接气泡 confirmEdit 补丁:上游产物里锚点恰好命中一次,补丁后 confirmEdit 不再调 sanitizeLinkHref', () => {
    const tooltip = path.join(sibling(kit, 'components'), 'lib/link-tooltip/index.js');
    const code = readFileSync(tooltip, 'utf-8');
    expect(code).toMatch(/const link = sanitizeLinkHref\(href\);/);
    const patched = patchLinkTooltipConfirm(code);
    expect(patched).not.toMatch(/const link = sanitizeLinkHref\(href\);/);
    // 气泡里显示的预览链接(<a href>)仍经 sanitize
    expect(patched).toMatch(/computed\(\(\) => sanitizeLinkHref\(src\.value\)\)/);
  });

  it('renderer 构建、dev 预打包与 vitest 都经过补丁', () => {
    const config = readFileSync(path.join(ROOT, 'electron.vite.config.ts'), 'utf-8');
    const renderer = config.slice(config.indexOf('renderer:'));
    expect(renderer).toMatch(/milkdownLinkHrefPlugin\(\)/);
    expect(renderer).toMatch(/esbuildOptions:\s*\{\s*plugins:\s*\[[^\]]*milkdownLinkHrefEsbuildPlugin\(\)/);
    const workspace = readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf-8');
    expect(workspace).toMatch(/plugins:\s*\[milkdownLinkHrefPlugin\(\)\][\s\S]*?name:\s*'milkdown-patched'/);
  });

  // unit project 排除了这些规范;CI 只跑 test:unit / --project unit —— 不显式带上 milkdown-patched,补丁失效时 CI 仍绿。
  it('CI 的单测入口(test:unit 脚本与 Windows 步骤)都包含 milkdown-patched project', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['test:unit']).toMatch(/--project milkdown-patched/);
    const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf-8');
    // 只看跑整个 unit project 的命令(Windows 稳定 worker 步骤);带具体规范路径的定向运行不需要。
    const whole = ci.split('\n').filter((l) => /vitest run --project unit\b/.test(l) && !/\ssrc\//.test(l));
    expect(whole.length).toBeGreaterThan(0);
    for (const line of whole) expect(line).toMatch(/--project milkdown-patched/);
  });
});
