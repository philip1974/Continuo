// 展开箭头瞬间换向 + CSS 位移 / 缩放过渡受「减少动态效果」控制的源码守护(jsdom 不做层叠,计算样式见
// tests/e2e/markdown-editor-style.spec.ts)。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();

function files(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...files(full, ext));
    } else if (ext.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** JSX 开始标签(按 {} 深度找结尾的 `>`)连同其后紧邻的文本 / 子表达式(到下一个 `<`)。 */
function jsxTags(code: string): string[] {
  const out: string[] = [];
  const re = /<[A-Za-z]/g;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 0;
    let i = m.index + 1;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0 && code[i - 1] !== '=') break;
    }
    const next = code.indexOf('<', i);
    out.push(code.slice(m.index, next === -1 ? code.length : next));
  }
  return out;
}

const ARROW = /(^|[\s'"`:])-?rotate-|rotate\(|chevron|twistie/i;

describe('树 / 列表展开箭头 — 瞬间换向,无任何过渡(VSCode tree.css .monaco-tl-twistie 无 transition)', () => {
  it('带 rotate- 类或 chevron / twistie 命名的元素不带 transition 类 / 内联 transition(含裸 transition、transition-all、transition-[…])', () => {
    const arrows: string[] = [];
    const offenders: string[] = [];
    for (const file of files(join(ROOT, 'src'), /\.tsx$/)) {
      for (const tag of jsxTags(readFileSync(file, 'utf8'))) {
        if (!ARROW.test(tag)) continue;
        arrows.push(tag);
        if (/\btransition/i.test(tag)) offenders.push(`${relative(ROOT, file)}: ${tag.slice(0, 120)}`);
      }
    }
    // 搜索结果文件行、大纲节点与大纲面板标题至少三处箭头被识别,防守护空转
    expect(arrows.length).toBeGreaterThanOrEqual(3);
    expect(offenders).toEqual([]);
  });

  it('src 内无 transition-transform', () => {
    const offenders = files(join(ROOT, 'src'), /\.(ts|tsx)$/)
      .filter((file) => /\btransition-transform\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});

interface Rule {
  file: string;
  selectors: string[];
  decls: string;
  reduce: boolean;
  media: boolean;
}

function parseCss(file: string): Rule[] {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const c of css) {
    if (c === '{') {
      stack.push(buf.split(';').pop()!.trim());
      buf = '';
    } else if (c === '}') {
      const prelude = stack.pop() ?? '';
      if (!prelude.startsWith('@') && buf.trim()) {
        rules.push({
          file,
          selectors: prelude.split(',').map((s) => s.replace(/\s+/g, ' ').trim()),
          decls: buf,
          reduce: stack.some((p) => /prefers-reduced-motion:\s*reduce/.test(p)),
          media: stack.some((p) => p.startsWith('@media')),
        });
      }
      buf = '';
    } else {
      buf += c;
    }
  }
  return rules;
}

const TIMING = /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|[\d.]+m?s|var\(.*\)|cubic-bezier\(.*\)|steps\(.*\))$/;

/** 规则是否过渡 transform(显式 transform / all,或简写未写属性名 = all)。 */
function animatesTransform(decls: string): boolean {
  for (const m of decls.matchAll(/(?:^|;)\s*transition(-property)?\s*:([^;]*)/g)) {
    const value = m[2]!.trim();
    if (value === 'none') continue;
    for (const seg of value.split(/,(?![^(]*\))/)) {
      const props = seg.trim().split(/\s+(?![^(]*\))/).filter((t) => !TIMING.test(t));
      if (props.length === 0 || props.some((p) => p === 'transform' || p === 'all')) return true;
    }
  }
  return false;
}

const neutralizes = (r: Rule) =>
  /(?:^|;)\s*transition\s*:\s*none\b/.test(r.decls) ||
  (/(?:^|;)\s*transition-property\s*:/.test(r.decls) && !animatesTransform(r.decls));

const lastClass = (sel: string) => /\.([\w-]+)[^.]*$/.exec(sel)?.[1];

/** Crepe 主题入口(MilkdownEditor.tsx 引入)经 @import 展开的全部 CSS。 */
function crepeCss(): string[] {
  const entry = join(ROOT, 'node_modules/@milkdown/crepe/lib/theme/common/style.css');
  return [...readFileSync(entry, 'utf8').matchAll(/@import\s+'([^']+)'/g)].map((m) => resolve(dirname(entry), m[1]!));
}

describe('CSS 位移 / 缩放过渡 — 展开箭头去掉,其余在 prefers-reduced-motion: reduce 下关闭', () => {
  const ownFiles = files(join(ROOT, 'src'), /\.css$/);
  const own = ownFiles.flatMap(parseCss);
  const milkdownOverride = parseCss(join(ROOT, 'src/styles/milkdown-font-override.css'));
  const crepe = crepeCss().flatMap(parseCss);
  const all = [...own, ...crepe];
  // 箭头:同一末级类名在某条规则里被 rotate(…) 旋转(如 Crepe 语言按钮 .expand-icon)
  const rotated = new Set(
    all.filter((r) => /transform\s*:[^;]*rotate\(/.test(r.decls)).flatMap((r) => r.selectors.map(lastClass)),
  );

  function check(rules: Rule[], overrides: Rule[]): string[] {
    const offenders: string[] = [];
    for (const r of rules) {
      if (r.reduce || !animatesTransform(r.decls)) continue;
      for (const sel of r.selectors) {
        const arrow = rotated.has(lastClass(sel));
        const ok = overrides.some(
          (o) => o.selectors.includes(sel) && neutralizes(o) && (arrow ? !o.media : o.reduce || !o.media),
        );
        if (!ok) offenders.push(`${relative(ROOT, r.file)}: ${sel}${arrow ? '(箭头,须无条件 transition: none)' : ''}`);
      }
    }
    return offenders;
  }

  it('能识别 Crepe 的 transform / all 过渡与语言按钮箭头(防守护空转)', () => {
    expect(crepe.some((r) => animatesTransform(r.decls))).toBe(true);
    expect(rotated.has('expand-icon')).toBe(true);
  });

  it('Continuo 自有 CSS:过渡 transform / all 的规则在 reduce 下有覆盖', () => {
    expect(check(own, own)).toEqual([]);
  });

  it('Crepe 主题:箭头在 milkdown-font-override.css 无条件 transition: none,其余在 reduce 下覆盖', () => {
    expect(check(crepe, milkdownOverride)).toEqual([]);
  });
});
