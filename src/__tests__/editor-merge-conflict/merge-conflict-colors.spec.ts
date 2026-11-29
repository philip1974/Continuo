// BDD: editor-merge-conflict / 颜色 token:四套主题都有值;叠底后正文 / 语法色 / 括号色对比度(亮暗 ≥ 4.5、高对比度 ≥ 7);
// 高对比度不铺底、标记行边框 merge.border ≥ 3;亮暗底色与画布可辨
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, over, toHex } from '../_helpers/contrast';

const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');
const TOKENS = read('styles/design-tokens.css');
const THEME = read('styles/theme.css');

type Sel = ':root' | '.dark' | '.hc-black' | '.hc-light';
function block(css: string, selector: Sel): string {
  const esc = selector.replace('.', '\\.');
  return css.match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
}
function palette(selector: Sel): Record<string, string> {
  const out: Record<string, string> = {};
  for (const css of [TOKENS, THEME]) {
    for (const m of block(css, selector).matchAll(/(--md-[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  }
  return out;
}
const tok = (p: Record<string, string>, name: string): string => {
  const v = p[`--md-${name}`];
  if (v === undefined) throw new Error(`missing --md-${name}`);
  return v;
};
/** transparent → 全透明(contrast helper 只认 hex / rgba)。 */
const color = (v: string): string => (v === 'transparent' ? 'rgba(0, 0, 0, 0)' : v);

const MERGE = ['current-header', 'current-content', 'incoming-header', 'incoming-content', 'common-header', 'common-content'];
const CONTENT_TEXT = [
  'on-surface',
  'syntax-keyword',
  'syntax-name',
  'syntax-function',
  'syntax-constant',
  'syntax-definition',
  'syntax-type',
  'syntax-operator',
  'syntax-comment',
  'syntax-string',
  'syntax-heading',
  'syntax-link',
  'syntax-invalid',
  'bracket-1',
  'bracket-2',
  'bracket-3',
  'bracket-unexpected',
];
/** 标记行文字:正文色 + 行尾说明(次要文字色)。 */
const HEADER_TEXT = ['on-surface', 'on-surface-variant'];

const THEMES: readonly (readonly [string, Sel, number])[] = [
  ['light', ':root', 4.5],
  ['dark', '.dark', 4.5],
  ['hcDark', '.hc-black', 7],
  ['hcLight', '.hc-light', 7],
];

describe.each(THEMES)('%s', (_name, sel, min) => {
  const p = palette(sel);
  const surface = tok(p, 'surface');
  const bg = (slot: string) => toHex(over(color(tok(p, `merge-${slot}`)), surface));

  it('七个 --md-merge-* 槽位都有值', () => {
    for (const slot of [...MERGE, 'border']) expect(p[`--md-merge-${slot}`], slot).toBeDefined();
  });

  it.each(MERGE.filter((s) => s.endsWith('-content')))(`内容行 %s 上的正文 / 语法色 / 括号色 ≥ ${min}`, (slot) => {
    for (const fg of CONTENT_TEXT) expect(contrastRatio(tok(p, fg), bg(slot)), fg).toBeGreaterThanOrEqual(min);
  });

  it.each(MERGE.filter((s) => s.endsWith('-header')))(`标记行 %s 上的正文 / 说明文字 ≥ ${min}`, (slot) => {
    for (const fg of HEADER_TEXT) expect(contrastRatio(tok(p, fg), bg(slot)), fg).toBeGreaterThanOrEqual(min);
  });
});

describe('亮 / 暗:铺底(VSCode merge.* 有色),当前 / 传入 / 共同祖先与画布可辨,merge.border 为 null', () => {
  it.each([':root', '.dark'] as const)('%s', (sel) => {
    const p = palette(sel);
    const surface = tok(p, 'surface');
    for (const slot of MERGE) {
      expect(contrastRatio(toHex(over(tok(p, `merge-${slot}`), surface)), surface), slot).toBeGreaterThanOrEqual(1.08);
    }
    // 标记行比内容行更显眼
    for (const side of ['current', 'incoming', 'common']) {
      const head = contrastRatio(toHex(over(tok(p, `merge-${side}-header`), surface)), surface);
      const content = contrastRatio(toHex(over(tok(p, `merge-${side}-content`), surface)), surface);
      expect(head, side).toBeGreaterThan(content);
    }
    expect(tok(p, 'merge-border')).toBe('transparent');
  });
});

describe('高对比度:不铺底(VSCode hcDark / hcLight 为 null),标记行 / 分隔线边框 merge.border(#c3df6f / #007acc)≥ 3', () => {
  it.each([
    ['.hc-black', '#c3df6f'],
    ['.hc-light', '#007acc'],
  ] as const)('%s', (sel, border) => {
    const p = palette(sel);
    for (const slot of MERGE) expect(tok(p, `merge-${slot}`), slot).toBe('transparent');
    expect(tok(p, 'merge-border')).toBe(border);
    expect(contrastRatio(border, tok(p, 'surface'))).toBeGreaterThanOrEqual(3);
  });
});

describe('扩展只用 token', () => {
  it('codemirror-merge-conflict 的颜色全部取 var(--md-*)', () => {
    const src = read('panels/Editor/codemirror-merge-conflict.ts');
    const theme = src.slice(src.indexOf('const mergeConflictTheme'));
    expect(theme).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    for (const slot of MERGE) expect(theme).toContain(`var(--md-merge-${slot})`);
    expect(theme).toContain('var(--md-merge-border)');
  });
});
