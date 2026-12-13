// Markdown 图片(span.co-md-image nodeView)的样式声明:行内显示、选中外框(含高对比)。jsdom 不做层叠计算,
// 真实计算样式与位置见 tests/e2e/editor-image-preview.spec.ts。见同目录 README。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const MD_CSS = read('src/styles/milkdown-font-override.css');
const HC_CSS = read('src/styles/high-contrast.css');

/** 选择器恰为 `selector` 的规则块内容(多个同名块拼接)。 */
function block(css: string, selector: string): string {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]!.trim().replace(/\s+/g, ' ') === selector) out.push(m[2]!);
  }
  return out.join('\n');
}

describe('Markdown 图片样式', () => {
  it('图片行内显示(盖过 Tailwind preflight 的 img { display: block })', () => {
    expect(block(MD_CSS, '.milkdown .ProseMirror .co-md-image img')).toMatch(/display:\s*inline\s*;/);
  });

  it('选中:外框画在图片 / 占位上(主色 2px),外层 span 不留淡底', () => {
    expect(block(MD_CSS, '.milkdown .ProseMirror .co-md-image.ProseMirror-selectednode > *')).toMatch(
      /outline:\s*2px solid var\(--crepe-color-primary\)/,
    );
    expect(block(MD_CSS, '.milkdown .ProseMirror .co-md-image.ProseMirror-selectednode')).toMatch(/background:\s*none/);
  });

  it('高对比:contrastActiveBorder 外框画在外侧', () => {
    const body = block(HC_CSS, ':root:is(.hc-black, .hc-light) .milkdown .ProseMirror .co-md-image.ProseMirror-selectednode > *');
    expect(body).toMatch(/outline:\s*2px solid var\(--md-contrast-active-border\)/);
    expect(body).toMatch(/outline-offset:\s*2px/);
  });
});
