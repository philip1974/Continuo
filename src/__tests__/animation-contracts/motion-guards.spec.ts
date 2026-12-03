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

/** 只有不含 `not`、且查询写明 `prefers-reduced-motion: reduce` 的 @media 才算「减少动态效果」分支。 */
const isReduceMedia = (prelude: string) =>
  /^@media\b/.test(prelude) && /prefers-reduced-motion\s*:\s*reduce\b/.test(prelude) && !/\bnot\b/.test(prelude);

/** 解析 CSS 文本为样式规则;支持原生嵌套(`&` / 隐式后代、规则内嵌 @media)。字符串与括号(如 `url(…)`)内的花括号
 * 不算块边界;花括号不配平 / 字符串未闭合时抛错(守护宁可失败也不静默错位)。 */
function parseCssText(file: string, text: string): Rule[] {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const stack: Block[] = [];
  let buf = '';
  let quote = '';
  let parens = 0;
  for (const c of css) {
    if (quote) {
      buf += c;
      if (c === quote && !buf.endsWith(`\\${c}`)) quote = '';
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
    } else if (c === '(' || c === ')') {
      parens += c === '(' ? 1 : -1;
      buf += c;
    } else if (parens > 0) {
      buf += c;
    } else if (c === '{') {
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
      if (!block) throw new Error(`${file}: 多余的 }`);
      block.decls.push(buf);
      const decls = block.decls.join(';');
      if (!block.skip && block.selectors && decls.replace(/;/g, '').trim()) {
        rules.push({
          file,
          selectors: block.selectors,
          decls,
          reduce: [...stack, block].some((b) => isReduceMedia(b.prelude)),
          media: [...stack, block].some((b) => b.prelude.startsWith('@media')),
        });
      }
      buf = '';
    } else {
      buf += c;
    }
  }
  if (quote || parens !== 0 || stack.length > 0) throw new Error(`${file}: 花括号 / 括号 / 引号不配平`);
  return rules;
}

const parseCss = (file: string) => parseCssText(file, readFileSync(file, 'utf8'));

const TIMING = /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|[\d.]+m?s|var\(.*\)|cubic-bezier\(.*\)|steps\(.*\))$/;

/** 位移 / 缩放 / 尺寸类属性:过渡它们 = 元素在屏幕上移动或伸缩(dockview 落点高亮补间 top / left / width / height)。 */
const MOVING =
  /^(all|transform|translate|scale|rotate|inset(-.+)?|top|right|bottom|left|(min-|max-)?(width|height|inline-size|block-size)|margin(-.+)?|padding(-.+)?)$/;

/** 规则是否过渡位移 / 缩放 / 尺寸(显式 MOVING 属性,或简写未写属性名 = all)。 */
function animatesMotion(decls: string): boolean {
  for (const m of decls.matchAll(/(?:^|;)\s*transition(-property)?\s*:([^;]*)/g)) {
    const value = m[2]!.replace(/!important/, '').trim();
    if (value === 'none') continue;
    for (const seg of value.split(/,(?![^(]*\))/)) {
      const props = seg.trim().split(/\s+(?![^(]*\))/).filter((t) => !TIMING.test(t));
      if (props.length === 0 || props.some((p) => MOVING.test(p))) return true;
    }
  }
  return false;
}

const neutralizes = (r: Rule) =>
  /(?:^|;)\s*transition\s*:\s*none\b/.test(r.decls) ||
  (/(?:^|;)\s*transition-property\s*:/.test(r.decls) && !animatesMotion(r.decls));

const lastClass = (sel: string) => /\.([\w-]+)[^.]*$/.exec(sel)?.[1];

/** 去掉函数伪类(`:not()` / `:is()` / `:where()` / `:has()` …)的参数,其中的类不在主体元素上。 */
const stripPseudoArgs = (sel: string) => {
  let s = sel;
  while (/\([^()]*\)/.test(s)) s = s.replace(/\([^()]*\)/g, '');
  return s;
};

/** 选择器最后一个复合选择器上(不含函数伪类参数)的类名。 */
const subjectClasses = (sel: string) =>
  new Set([...(/[^\s>+~]+$/.exec(stripPseudoArgs(sel))?.[0] ?? '').matchAll(/\.([\w-]+)/g)].map((m) => m[1]!));

/** 选择器主体是伪元素(`::after` 及单冒号旧写法):伪元素是独立盒子,主体元素上的覆盖管不到它。 */
const hasPseudoElement = (sel: string) => /::|:(?:before|after|first-line|first-letter)\b/.test(stripPseudoArgs(sel));

/** 覆盖规则 o 是否盖住选择器 sel:同一选择器(同特异性,覆盖文件后引入);或 o 以 `transition: none !important` 作用于
 * 单个类复合选择器(如 dockview 自带 reduce 块的 `.dv-tab`),其类全在 sel 的主体上(!important 无视特异性),
 * 且 sel 不是伪元素。 */
const covers = (o: Rule, sel: string) =>
  o.selectors.includes(sel) ||
  (/(?:^|;)\s*transition\s*:\s*none\s*!important/.test(o.decls) &&
    !hasPseudoElement(sel) &&
    o.selectors.some((os) => /^(\.[\w-]+)+$/.test(os) && [...subjectClasses(os)].every((c) => subjectClasses(sel).has(c))));

/** `@import 'x'` / `@import url(x)` / `@import url("x")` 的路径。 */
const importSpecs = (css: string) =>
  [...css.matchAll(/@import\s+(?:url\(\s*(['"]?)([^'")\s]+)\1\s*\)|(['"])([^'"]+)\3)/g)].map((m) => (m[2] ?? m[4])!);

/** 入口 CSS 经 @import 递归展开的全部文件(相对路径与包路径,按 Node 模块解析;已访问的跳过,防循环)。 */
function importClosure(entry: string, seen = new Set<string>()): string[] {
  if (seen.has(entry)) return [];
  seen.add(entry);
  const css = readFileSync(entry, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const deps = importSpecs(css).map((spec) =>
    spec.startsWith('.') || spec.startsWith('/') ? resolve(dirname(entry), spec) : createRequire(entry).resolve(spec),
  );
  return [entry, ...deps.flatMap((d) => importClosure(d, seen))];
}

/** Crepe 主题入口(MilkdownEditor.tsx 引入)经 @import 展开的全部 CSS。 */
const crepeCss = () => importClosure(join(ROOT, 'node_modules/@milkdown/crepe/lib/theme/common/style.css'));

/** dockview 样式(DockShell.tsx 引入 `dockview-react/dist/styles/dockview.css`)经 @import 展开的全部 CSS。 */
const dockviewCss = () =>
  importClosure(createRequire(join(ROOT, 'package.json')).resolve('dockview-react/dist/styles/dockview.css'));

describe('CSS 解析 / 收集(守护自身)', () => {
  it('原生嵌套:父规则在嵌套块前后的声明都保留,嵌套选择器按 & / 后代展开,规则内 @media 沿用父选择器', () => {
    const rules = parseCssText(
      'x.css',
      `.a { transition: transform 1s; &:hover { opacity: 1; } color: red;
         .b, &.c { top: 0 }
         @media (prefers-reduced-motion: reduce) { transition: none } }`,
    );
    const a = rules.find((r) => r.selectors.join() === '.a' && !r.media)!;
    expect(animatesMotion(a.decls)).toBe(true);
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

  it('字符串 / url() 里的花括号不算块边界;花括号不配平、字符串未闭合时抛错', () => {
    const rules = parseCssText(
      'x.css',
      `.a::before { content: "}{"; background: url(a{b}.svg) } .b { transition: top 1s }`,
    );
    expect(rules.map((r) => r.selectors.join())).toEqual(['.a::before', '.b']);
    expect(() => parseCssText('x.css', '.a { color: red')).toThrow();
    expect(() => parseCssText('x.css', '.a { color: red } }')).toThrow();
    expect(() => parseCssText('x.css', '.a { content: "x }')).toThrow();
  });

  it('只有不含 not 的 prefers-reduced-motion: reduce 查询算 reduce 分支', () => {
    const reduceOf = (q: string) => parseCssText('x.css', `@media ${q} { .a { transition: none } }`)[0]!.reduce;
    expect(reduceOf('(prefers-reduced-motion: reduce)')).toBe(true);
    expect(reduceOf('screen and (prefers-reduced-motion:reduce)')).toBe(true);
    expect(reduceOf('not (prefers-reduced-motion: reduce)')).toBe(false);
    expect(reduceOf('not all and (prefers-reduced-motion: reduce)')).toBe(false);
    expect(reduceOf('(prefers-reduced-motion: no-preference)')).toBe(false);
  });

  it('位移 / 尺寸属性(top / left / width / height / inset / margin / padding / translate)算位移过渡,颜色 / 透明度不算', () => {
    for (const v of ['top 70ms ease-out', 'opacity 1s, left 1s', 'width 1s', 'max-height .2s', 'inset 1s', 'margin-left 1s', 'translate 1s', 'all 1s', '1s'])
      expect(animatesMotion(`transition: ${v}`), v).toBe(true);
    for (const v of ['opacity 1s', 'background-color 1s, color 1s', 'none', 'outline-color 1s'])
      expect(animatesMotion(`transition: ${v}`), v).toBe(false);
  });

  it('@import url(x.css) 不带引号也展开', () => {
    expect(importSpecs(`@import url(./a.css); @import url( "b.css" ); @import 'c.css';`)).toEqual([
      './a.css',
      'b.css',
      'c.css',
    ]);
  });

  it('!important 的单类 transition: none 覆盖主体带该类的规则;普通覆盖只认同一选择器', () => {
    const [imp] = parseCssText('x.css', '.dv-tab { transition: none !important }');
    const [plain] = parseCssText('x.css', '.dv-tab { transition: none }');
    expect(covers(imp!, '.dv-tabs-container-vertical .dv-tab.dv-tab--dragging')).toBe(true);
    expect(covers(imp!, '.dv-tab .dv-inner')).toBe(false);
    expect(covers(plain!, '.dv-tab.dv-tab--dragging')).toBe(false);
    expect(covers(plain!, '.dv-tab')).toBe(true);
  });

  it('!important 单类覆盖不算盖住伪元素(独立盒子)与 :not() / :is() 参数里的类', () => {
    const [imp] = parseCssText('x.css', '.dv-tab { transition: none !important }');
    expect(covers(imp!, '.dv-tab::after')).toBe(false);
    expect(covers(imp!, '.dv-tab:before')).toBe(false);
    expect(covers(imp!, '.x:not(.dv-tab)')).toBe(false);
    expect(covers(imp!, '.x:is(.a .dv-tab)')).toBe(false);
    expect(covers(imp!, '.dv-tab:not(.x):hover')).toBe(true);
  });
});

describe('CSS 位移 / 缩放 / 尺寸过渡 — 展开箭头去掉,其余在 prefers-reduced-motion: reduce 下关闭', () => {
  const ownFiles = files(join(ROOT, 'src'), /\.css$/);
  const own = ownFiles.flatMap(parseCss);
  const milkdownOverride = parseCss(join(ROOT, 'src/styles/milkdown-font-override.css'));
  const dockviewOverride = parseCss(join(ROOT, 'src/styles/dockview.css'));
  const crepe = crepeCss().flatMap(parseCss);
  const dockview = dockviewCss().flatMap(parseCss);
  const all = [...own, ...crepe, ...dockview];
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
      if (r.reduce || !animatesMotion(r.decls)) continue;
      for (const sel of r.selectors) {
        const cls = lastClass(sel);
        const arrow = cls !== undefined && rotated.has(cls);
        const ok = overrides.some(
          (o) => covers(o, sel) && neutralizes(o) && (arrow ? !o.media : o.reduce || !o.media),
        );
        if (!ok) offenders.push(`${relative(ROOT, r.file)}: ${sel}${arrow ? '(箭头,须无条件 transition: none)' : ''}`);
      }
    }
    return offenders;
  }

  it('能识别 Crepe 的 transform / all 过渡、语言按钮箭头与 dockview 落点高亮的位移过渡(防守护空转)', () => {
    expect(crepe.some((r) => animatesMotion(r.decls))).toBe(true);
    expect(rotated.has('expand-icon')).toBe(true);
    expect([...rotated].every((c) => typeof c === 'string')).toBe(true);
    const moving = dockview.filter((r) => animatesMotion(r.decls)).flatMap((r) => r.selectors);
    expect(moving).toEqual(
      expect.arrayContaining([
        '.dv-drop-target-container .dv-drop-target-anchor',
        '.dv-drop-target > .dv-drop-target-dropzone > .dv-drop-target-selection',
      ]),
    );
  });

  it('Continuo 自有 CSS:位移 / 尺寸过渡的规则在 reduce 下有覆盖', () => {
    expect(check(own, own)).toEqual([]);
  });

  it('Crepe 主题:箭头在 milkdown-font-override.css 无条件 transition: none,其余在 reduce 下覆盖', () => {
    expect(check(crepe, milkdownOverride)).toEqual([]);
  });

  it('dockview:位移 / 尺寸过渡在 dockview 自带或 src/styles/dockview.css 的 reduce 块中覆盖', () => {
    expect(check(dockview, [...dockview, ...dockviewOverride])).toEqual([]);
  });
});
