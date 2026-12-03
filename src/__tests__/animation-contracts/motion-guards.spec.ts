// 展开箭头瞬间换向 + CSS 位移 / 缩放过渡受「减少动态效果」控制的源码守护(jsdom 不做层叠,计算样式见
// tests/e2e/markdown-editor-style.spec.ts)。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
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

interface Block {
  prelude: string;
  /** 生效选择器:样式规则按 `&`(无 `&` 则后代)展开父选择器;@media / @supports 沿用外层样式规则的选择器。 */
  selectors: string[] | null;
  /** 嵌套块前后的声明都归本块。 */
  decls: string[];
  /** @keyframes 及其内部:帧选择器(from / to / 50%)不是元素选择器,不产出规则。 */
  skip: boolean;
}

const splitList = (s: string) =>
  s
    .split(/,(?![^(]*\))/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** 解析 CSS 文本为样式规则;支持原生嵌套(`&` / 隐式后代、规则内嵌 @media)。 */
function parseCssText(file: string, text: string): Rule[] {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const stack: Block[] = [];
  let buf = '';
  for (const c of css) {
    if (c === '{') {
      const cut = buf.lastIndexOf(';');
      const parent = stack.at(-1);
      if (parent) parent.decls.push(buf.slice(0, cut + 1));
      const prelude = buf.slice(cut + 1).replace(/\s+/g, ' ').trim();
      const at = prelude.startsWith('@');
      const skip = (parent?.skip ?? false) || /^@(-\w+-)?keyframes\b/.test(prelude);
      let selectors: string[] | null = null;
      if (at) {
        if (/^@(media|supports|container|layer)\b/.test(prelude)) selectors = parent?.selectors ?? null;
      } else {
        const own = splitList(prelude);
        const outer = parent?.selectors;
        selectors = outer
          ? outer.flatMap((p) => own.map((s) => (s.includes('&') ? s.replaceAll('&', p) : `${p} ${s}`)))
          : own;
      }
      stack.push({ prelude, selectors, decls: [], skip });
      buf = '';
    } else if (c === '}') {
      const block = stack.pop();
      if (block) {
        block.decls.push(buf);
        const decls = block.decls.join(';');
        if (!block.skip && block.selectors && decls.replace(/;/g, '').trim()) {
          rules.push({
            file,
            selectors: block.selectors,
            decls,
            reduce: [...stack, block].some((b) => /prefers-reduced-motion:\s*reduce/.test(b.prelude)),
            media: [...stack, block].some((b) => b.prelude.startsWith('@media')),
          });
        }
      }
      buf = '';
    } else {
      buf += c;
    }
  }
  return rules;
}

const parseCss = (file: string) => parseCssText(file, readFileSync(file, 'utf8'));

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

/** 入口 CSS 经 @import 递归展开的全部文件(相对路径与包路径,按 Node 模块解析;已访问的跳过,防循环)。 */
function importClosure(entry: string, seen = new Set<string>()): string[] {
  if (seen.has(entry)) return [];
  seen.add(entry);
  const css = readFileSync(entry, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const deps = [...css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g)].map(({ 1: spec }) =>
    spec!.startsWith('.') || spec!.startsWith('/') ? resolve(dirname(entry), spec!) : createRequire(entry).resolve(spec!),
  );
  return [entry, ...deps.flatMap((d) => importClosure(d, seen))];
}

/** Crepe 主题入口(MilkdownEditor.tsx 引入)经 @import 展开的全部 CSS。 */
const crepeCss = () => importClosure(join(ROOT, 'node_modules/@milkdown/crepe/lib/theme/common/style.css'));

describe('CSS 解析 / 收集(守护自身)', () => {
  it('原生嵌套:父规则在嵌套块前后的声明都保留,嵌套选择器按 & / 后代展开,规则内 @media 沿用父选择器', () => {
    const rules = parseCssText(
      'x.css',
      `.a { transition: transform 1s; &:hover { opacity: 1; } color: red;
         .b, &.c { top: 0 }
         @media (prefers-reduced-motion: reduce) { transition: none } }`,
    );
    const a = rules.find((r) => r.selectors.join() === '.a' && !r.media)!;
    expect(animatesTransform(a.decls)).toBe(true);
    expect(a.decls).toMatch(/color: red/);
    expect(rules.map((r) => r.selectors.join())).toEqual(
      expect.arrayContaining(['.a:hover', '.a .b,.a.c']),
    );
    const reduce = rules.find((r) => r.reduce)!;
    expect(reduce.selectors).toEqual(['.a']);
    expect(neutralizes(reduce)).toBe(true);
  });

  it('@keyframes 的帧不当规则(不进 rotated 集合)', () => {
    const rules = parseCssText('x.css', '@keyframes spin { to { transform: rotate(360deg) } } .x { color: red }');
    expect(rules.map((r) => r.selectors)).toEqual([['.x']]);
  });

  it('Crepe 主题递归展开二级 @import(含包路径)', () => {
    const names = crepeCss().map((f) => relative(ROOT, f));
    for (const tail of ['gapcursor.css', 'virtual-cursor.css', 'katex.min.css', 'tables.css'])
      expect(names.some((n) => n.endsWith(tail))).toBe(true);
  });
});

describe('CSS 位移 / 缩放过渡 — 展开箭头去掉,其余在 prefers-reduced-motion: reduce 下关闭', () => {
  const ownFiles = files(join(ROOT, 'src'), /\.css$/);
  const own = ownFiles.flatMap(parseCss);
  const milkdownOverride = parseCss(join(ROOT, 'src/styles/milkdown-font-override.css'));
  const crepe = crepeCss().flatMap(parseCss);
  const all = [...own, ...crepe];
  // 箭头:同一末级类名在某条规则里被 rotate(…) 旋转(如 Crepe 语言按钮 .expand-icon)
  const rotated = new Set(
    all
      .filter((r) => /transform\s*:[^;]*rotate\(/.test(r.decls))
      .flatMap((r) => r.selectors.map(lastClass))
      .filter((c): c is string => c !== undefined),
  );

  function check(rules: Rule[], overrides: Rule[]): string[] {
    const offenders: string[] = [];
    for (const r of rules) {
      if (r.reduce || !animatesTransform(r.decls)) continue;
      for (const sel of r.selectors) {
        const cls = lastClass(sel);
        const arrow = cls !== undefined && rotated.has(cls);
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
    expect([...rotated].every((c) => typeof c === 'string')).toBe(true);
  });

  it('Continuo 自有 CSS:过渡 transform / all 的规则在 reduce 下有覆盖', () => {
    expect(check(own, own)).toEqual([]);
  });

  it('Crepe 主题:箭头在 milkdown-font-override.css 无条件 transition: none,其余在 reduce 下覆盖', () => {
    expect(check(crepe, milkdownOverride)).toEqual([]);
  });
});
