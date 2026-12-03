// @vitest-environment jsdom
// 代码编辑器(CodeEditor:代码文件 + Markdown Source 模式)的外观与 Markdown frontmatter 解析。
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { ensureSyntaxTree, highlightingFor } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { autocompletion } from '@codemirror/autocomplete';
import { CodeEditor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { EDITOR_LINE_LAYOUT_THEME } from '../../panels/Editor/editor-line-layout';
import { ThemeContext } from '../../theme/ThemeProvider';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

function nodeNames(doc: string, lang = pickLanguage('README.md', 'markdown')): string[] {
  const state = EditorState.create({ doc, extensions: [lang] });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000);
  const names: string[] = [];
  tree?.iterate({ enter: (n) => void names.push(n.name) });
  return names;
}

/** 当前文档里 CodeMirror 注入的全部样式文本(StyleModule 挂在 adoptedStyleSheets 或 <style>)。 */
function injectedCss(): string {
  const fromTags = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const adopted = (document.adoptedStyleSheets ?? [])
    .flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText))
    .join('\n');
  return `${fromTags}\n${adopted}`;
}

async function mount(theme: 'dark' | 'light', fileName = 'a.ts', value = 'const a = 1;\n') {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const utils = render(
    <ThemeContext.Provider value={{ mode: theme, resolved: theme, setMode: () => {} }}>
      <CodeEditor tabId={`/${fileName}`} value={value} fileName={fileName} />
    </ThemeContext.Provider>,
  );
  await act(async () => {});
  const el = utils.container.querySelector<HTMLElement>('.cm-editor');
  if (!el) throw new Error('no .cm-editor');
  return EditorView.findFromDOM(el)!;
}

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
});

/** 编辑器主题(编辑器根上的 ͼ 类)里选择器恰为 `.<主题类><rest>` 的规则的声明(jsdom 计算样式不按优先级层叠,直接读规则)。 */
function themeRuleBodies(view: EditorView, rest: string): string[] {
  const classes = [...view.dom.classList].filter((c) => c.startsWith('ͼ'));
  const out: string[] = [];
  for (const m of injectedCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (selectors.some((s) => classes.some((c) => s === `.${c}${rest}`))) out.push(m[2]!);
  }
  return out;
}

/** 只挂 Markdown 代码块主题的独立视图(用完 destroy)。 */
function codeBlockView(): EditorView {
  return new EditorView({ state: EditorState.create({ doc: 'x', extensions: [markdownCodeBlockTheme] }) });
}

// 第 213 轮 B 组 2:VSCode editor.fontLigatures 默认 false → 编辑器正文 font-feature-settings: "liga" off, "calt" off
//(editorOptions.ts EditorFontLigatures.OFF);Continuo 无该设置,固定关闭。代码编辑器 / Markdown 源码 / 冲突比较 / 搜索编辑器
// 共用 codeEditorTheme,Markdown 代码块共用 markdownCodeBlockTheme。
describe('编辑器正文默认不用连字(VSCode editor.fontLigatures 默认 false)', () => {
  const OFF = /font-feature-settings: "liga" off, "calt" off/;
  it.each(['dark', 'light'] as const)('%s:代码编辑器 .cm-scroller 关 liga / calt', async (theme) => {
    const view = await mount(theme);
    expect(themeRuleBodies(view, ' .cm-scroller').join()).toMatch(OFF);
  });
  it('Markdown 代码块同样关闭', () => {
    const view = codeBlockView();
    try {
      expect(themeRuleBodies(view, ' .cm-scroller').join()).toMatch(OFF);
    } finally {
      view.destroy();
    }
  });
});

// 第 213 轮 B 组 3:不配对括号曾与配对括号同底色。VSCode bracketMatching.ts _updateBrackets 只给配上的括号对加装饰,配不上的
// 不画;Markdown 代码块(Crepe 原版 bracketMatching)的 baseTheme 红底 #bb555544 也须盖掉。
describe('括号匹配:只有配上的括号画底色', () => {
  const PRIMARY = /background-color: color-mix\(in srgb, var\(--md-primary\)/;
  it.each(['dark', 'light'] as const)('%s:代码编辑器配上的括号画主色底,配不上的透明', async (theme) => {
    const view = await mount(theme);
    expect(themeRuleBodies(view, '.cm-focused .cm-matchingBracket').join()).toMatch(PRIMARY);
    const non = themeRuleBodies(view, '.cm-focused .cm-nonmatchingBracket').join();
    expect(non).toMatch(/background-color: transparent/);
    expect(non).not.toMatch(PRIMARY);
  });
  it('Markdown 代码块同样:配不上的括号透明(盖掉 baseTheme 红底)', () => {
    const view = codeBlockView();
    try {
      expect(themeRuleBodies(view, '.cm-focused .cm-nonmatchingBracket').join()).toMatch(/background-color: transparent/);
    } finally {
      view.destroy();
    }
  });
  it('高对比度:只给配上的括号画边框', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/high-contrast.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.cm-matchingBracket/);
    expect(css).not.toMatch(/\.cm-nonmatchingBracket/);
  });
});

describe('Markdown Source:YAML frontmatter', () => {
  it('文首 --- 包起来的 frontmatter 按 YAML 解析,不被当成 Setext 标题', () => {
    const names = nodeNames('---\ntitle: Test\ntags: [a, b]\n---\n\n# Heading\n\nbody\n');
    expect(names).not.toContain('SetextHeading2');
    expect(names).toContain('ATXHeading1');
    // YAML 键值对确实按 YAML 语法解析
    expect(names.some((n) => n === 'Pair' || n === 'Key')).toBe(true);
  });

  it('.md 文件名推断出的语言同样识别 frontmatter;没有 frontmatter 的文档照常解析', () => {
    expect(nodeNames('---\ntitle: T\n---\n', pickLanguage('notes.md'))).not.toContain('SetextHeading2');
    expect(nodeNames('Title\n---\n\ntext\n')).toContain('SetextHeading2');
  });
});

describe('CodeEditor 主题接设计 token', () => {
  it.each(['dark', 'light'] as const)('%s:背景 / gutter / 字体取自 --md-* / 编辑器字体变量(缺省 --wm-font-mono),不带 oneDark 固定底色', async (theme) => {
    await mount(theme);
    const css = injectedCss();
    expect(css).toMatch(/background(-color)?:\s*var\(--md-surface\)/);
    expect(css).toContain('var(--wm-editor-font-family, var(--wm-font-mono))');
    expect(css).toMatch(/\.cm-gutters[^}]*var\(--md-/);
    expect(css).not.toMatch(/#282c34/i);
  });

  it.each(['dark', 'light'] as const)('%s:聚焦时不画 CodeMirror 内置 1px dotted 轮廓(VSCode 编辑器聚焦无边框)', async (theme) => {
    await mount(theme);
    expect(injectedCss()).toMatch(/\.cm-focused\s*\{\s*outline:\s*none/);
  });

  it('暗色声明为 dark 主题,亮色不是(CodeMirror 内建样式按此选亮 / 暗变体)', async () => {
    expect((await mount('dark')).state.facet(EditorView.darkTheme)).toBe(true);
    cleanup();
    expect((await mount('light')).state.facet(EditorView.darkTheme)).toBe(false);
  });

  it('亮色有语法高亮且标题不加下划线', async () => {
    const light = await mount('light');
    expect(highlightingFor(light.state, [tags.keyword])).toBeTruthy();
    const headingClass = highlightingFor(light.state, [tags.heading]);
    expect(headingClass).toBeTruthy();
    const css = injectedCss();
    const rule = css.split('}').find((r) => headingClass!.split(' ').some((c) => r.includes(`.${c}`)));
    expect(rule ?? '').not.toContain('underline');
  });
});

/** 在编辑器根里放一个与 @codemirror/autocomplete 同结构的补全列表(tooltip 默认挂在 view.dom 里),返回 ul / li。 */
function completionList(view: EditorView): { ul: HTMLElement; li: HTMLElement } {
  const tooltip = document.createElement('div');
  tooltip.className = 'cm-tooltip cm-tooltip-autocomplete';
  const ul = document.createElement('ul');
  const li = document.createElement('li');
  ul.appendChild(li);
  tooltip.appendChild(ul);
  view.dom.appendChild(tooltip);
  return { ul, li };
}

// 第 172 轮 B 组 1:补全列表曾是 @codemirror/autocomplete 自带的 monospace、行高 1.2(+ 上下 1px 内边距),不随 editor.fontFamily。
// VSCode suggestWidgetRenderer:列表字体族 / 字号 / 行高取编辑器 fontInfo,每项高 = 行高。
describe('补全列表字体与行高同编辑器正文', () => {
  it.each(['dark', 'light'] as const)('%s:代码编辑器的补全列表取编辑器字体变量与行高变量,项无上下内边距', async (theme) => {
    const view = await mount(theme);
    const { ul, li } = completionList(view);
    expect(getComputedStyle(ul).fontFamily).toBe('var(--wm-editor-font-family, var(--wm-font-mono))');
    expect(getComputedStyle(li).lineHeight).toBe('var(--wm-editor-line-height, 1.4)');
    expect(getComputedStyle(li).paddingTop).toBe('0px');
    expect(getComputedStyle(li).paddingBottom).toBe('0px');
    // 图标(90% 字号的 inline-block)顶对齐,不按基线把项撑得比行高高
    const icon = document.createElement('div');
    icon.className = 'cm-completionIcon';
    li.appendChild(icon);
    expect(getComputedStyle(icon).verticalAlign).toBe('top');
  });

  // 第 173 轮 A1:列表最大高度曾仍是 baseTheme 的 10em(按字号),项行高随 editor.lineHeight 变大后可见项锐减且末项截半。
  // VSCode suggestWidget 列表高 = 项数 × itemHeight;此处按项高取 7 项(默认行高下与原 10em ≈ 7.4 项接近)。
  it('代码编辑器:补全列表最大高度 = 7 × 项行高(行高缺省时 1.4em,与项行高同一来源)', async () => {
    const view = await mount('dark');
    const { ul } = completionList(view);
    expect(getComputedStyle(ul).maxHeight).toBe('calc(7 * var(--wm-editor-line-height, 1.4em))');
  });

  // 第 210 轮 B 组 4:命中字符只有 baseTheme 的下划线;VSCode suggest 命中字符加粗 + list.highlightForeground(同命令面板 --md-list-highlight)。
  // 第 210 轮 B 组 1:补全源重查期间列表停用,选中项底色闪成 baseTheme 硬编码的 #444 / #777。
  it.each(['dark', 'light'] as const)('%s:命中字符加粗 + 列表命中色、无下划线;列表停用时选中项底色仍是主题 token', async (theme) => {
    const view = await mount(theme);
    const { li } = completionList(view);
    li.setAttribute('aria-selected', 'true');
    const matched = document.createElement('span');
    matched.className = 'cm-completionMatchedText';
    li.appendChild(matched);
    expect(getComputedStyle(matched).fontWeight).toBe('bold');
    expect(getComputedStyle(matched).color).toBe('var(--md-list-highlight)');
    expect(getComputedStyle(matched).textDecoration).toBe('none');
    li.closest('.cm-tooltip')!.classList.add('cm-tooltip-autocomplete-disabled');
    // baseTheme 的停用色规则(同权重 `.ͼ3 .cm-tooltip-autocomplete-disabled ul li[aria-selected]`)在共用样式表里可能排在后面:模拟它在最后
    const base = document.createElement('style');
    base.textContent = '.cm-editor .cm-tooltip-autocomplete-disabled ul li[aria-selected] { background-color: #444; }';
    document.head.appendChild(base);
    try {
      expect(getComputedStyle(li).backgroundColor).toBe('var(--md-surface-container-highest)');
    } finally {
      base.remove();
    }
  });

  it('Markdown 代码块:字体同编辑器字体变量,行高同代码块正文(CodeMirror 默认 1.4,代码块不跟随 editor.lineHeight)', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'const a = 1;', extensions: [autocompletion(), markdownCodeBlockTheme] }),
    });
    try {
      const { ul, li } = completionList(view);
      expect(getComputedStyle(ul).fontFamily).toBe('var(--wm-editor-font-family, var(--wm-font-mono))');
      expect(getComputedStyle(li).lineHeight).toBe('1.4');
      expect(getComputedStyle(li).paddingTop).toBe('0px');
      // 7 项 × 1.4(计算值化简为 9.8em)
      expect(getComputedStyle(ul).maxHeight).toBe('calc(9.8em)');
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

// 语法色进 theme.css 自有槽位 --md-syntax-*(light / dark 各一套),HighlightStyle 只引用 var(--md-syntax-*):
// 一套高亮两主题通用,切主题靠 <html class="dark"> 即时生效;组件里不再有字面 hex。
describe('语法高亮走 --md-syntax-* token', () => {
  const read = (rel: string): string => readFileSync(join(__dirname, '..', '..', rel), 'utf-8');
  const block = (css: string, sel: ':root' | '.dark'): string =>
    css.match(new RegExp(`${sel === ':root' ? ':root' : '\\.dark'}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
  const slots = (b: string): Map<string, string> =>
    new Map([...b.matchAll(/(--md-syntax-[a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!]));
  const lum = (h: string): number => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const themeCss = read('styles/theme.css');
  const tokensCss = read('styles/design-tokens.css');

  it('theme.css 的 :root 与 .dark 定义同一组 --md-syntax-* 槽位', () => {
    const light = slots(block(themeCss, ':root'));
    const dark = slots(block(themeCss, '.dark'));
    expect(light.size).toBeGreaterThanOrEqual(8);
    expect([...light.keys()].sort()).toEqual([...dark.keys()].sort());
  });

  it.each([':root', '.dark'] as const)('%s:每个语法色对编辑器底色(--md-surface)≥ 4.5', (sel) => {
    const surface = block(tokensCss, sel).match(/--md-surface:\s*(#[0-9a-f]{6});/i)?.[1] ?? '';
    expect(surface).not.toBe('');
    for (const [name, color] of slots(block(themeCss, sel))) {
      expect(contrast(color, surface), `${sel} ${name} ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('暗色沿用 oneDark 配色(keyword 紫 #c678dd)', () => {
    expect(slots(block(themeCss, '.dark')).get('--md-syntax-keyword')?.toLowerCase()).toBe('#c678dd');
  });

  it('code-editor-theme.ts 不含字面 hex 色值,HighlightStyle 引用的槽位都在 theme.css 定义', () => {
    const src = read('panels/Editor/code-editor-theme.ts');
    expect(src).not.toMatch(/['"]#[0-9a-f]{3,8}['"]/i);
    const used = [...src.matchAll(/var\((--md-syntax-[a-z-]+)\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    const defined = slots(block(themeCss, ':root'));
    for (const name of used) expect(defined.has(name), name).toBe(true);
  });

  it('亮 / 暗挂同一套 HighlightStyle(同 tag 同 class),注入样式取 var(--md-syntax-*)', async () => {
    const light = await mount('light');
    const lightClass = highlightingFor(light.state, [tags.keyword]);
    expect(injectedCss()).toContain('var(--md-syntax-keyword)');
    cleanup();
    const dark = await mount('dark');
    expect(highlightingFor(dark.state, [tags.keyword])).toBe(lightClass);
  });
});

// Markdown 编辑模式(Crepe)的代码块:不传 theme 时 Crepe 用 oneDark,亮色主题下仍是深色配色(正文 #abb2bf 压在
// 浅底上)。改用同一套 --md-syntax-* HighlightStyle,亮 / 暗同一个扩展;代码块外框与编辑区 / gutter 底色都是
// --crepe-color-surface(= --md-surface-container;Milkdown 7.23.1 起编辑区底色由 CodeMirror 主题给,Milkdown/milkdown#2549),
// 语法色对它同样 ≥ 4.5(四套主题)。
describe('Markdown 编辑模式代码块主题', () => {
  const themeCss = readFileSync(join(process.cwd(), 'src/styles/theme.css'), 'utf8');
  const tokensCss = readFileSync(join(process.cwd(), 'src/styles/design-tokens.css'), 'utf8');
  type Sel = ':root' | '.dark' | '.hc-black' | '.hc-light';
  const rawBlock = (css: string, sel: Sel): string =>
    css.match(new RegExp(`^${sel.replace('.', '\\.')}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm'))?.[1] ?? '';
  // 高对比度块只覆盖部分槽位:hc-black 与 .dark 同挂(排在其后)、hc-light 落回 :root
  const FALLBACK: Record<Sel, Sel | null> = { ':root': null, '.dark': null, '.hc-black': '.dark', '.hc-light': ':root' };
  const block = (css: string, sel: Sel): string => {
    const base = FALLBACK[sel];
    return `${base ? rawBlock(css, base) : ''}\n${rawBlock(css, sel)}`;
  };
  const slotsOf = (b: string): Map<string, string> =>
    new Map([...b.matchAll(/(--md-syntax-[a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!]));
  const hex = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = (h: string): number => {
    const [r, g, b] = hex(h).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it('Markdown 代码块的 CodeMirror 聚焦时同样不画内置 dotted 轮廓', () => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'x', extensions: [markdownCodeBlockTheme] }),
    });
    try {
      // 主题类挂在 view.dom 上,注入的规则以它为前缀
      const themeClasses = [...view.dom.classList].filter((c) => !c.startsWith('cm-'));
      const css = injectedCss();
      expect(
        themeClasses.some((c) => new RegExp(`\\.${c}\\.cm-focused\\s*\\{\\s*outline:\\s*none`).test(css)),
      ).toBe(true);
    } finally {
      view.destroy();
    }
  });

  it('与代码编辑器同一套 HighlightStyle(同 tag 同 class),不声明 dark(亮 / 暗共用一个扩展)', async () => {
    const editor = await mount('light');
    const view = new EditorView({
      state: EditorState.create({ doc: 'const a = 1;', extensions: [markdownCodeBlockTheme] }),
    });
    try {
      expect(highlightingFor(view.state, [tags.keyword])).toBe(highlightingFor(editor.state, [tags.keyword]));
      expect(view.state.facet(EditorView.darkTheme)).toBe(false);
    } finally {
      view.destroy();
    }
  });

  it.each([':root', '.dark', '.hc-black', '.hc-light'] as const)(
    '%s:每个语法色对代码块底色(--crepe-color-surface = --md-surface-container)≥ 4.5',
    (sel) => {
      // 代码块底色槽位:milkdown-font-override.css 把 --crepe-color-surface 映射到 --md-surface-container
      const crepe = readFileSync(join(process.cwd(), 'src/styles/milkdown-font-override.css'), 'utf8');
      expect(crepe).toMatch(/--crepe-color-surface:\s*var\(--md-surface-container\);/);
      const surfaces = [...block(tokensCss, sel).matchAll(/--md-surface-container:\s*(#[0-9a-f]{6});/gi)];
      const surface = surfaces.at(-1)?.[1] ?? '';
      expect(surface).not.toBe('');
      const slots = slotsOf(block(themeCss, sel));
      expect(slots.size).toBeGreaterThanOrEqual(8);
      for (const [name, color] of slots) {
        expect(contrast(color, surface), `${sel} ${name} ${color}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  // Milkdown 7.23.1 升级回归:Crepe CSS 不再给 .cm-editor / .cm-gutters 上色,chromeTheme 的 --md-surface 让编辑区与外框两种底色
  it('编辑区与 gutter 底色 = 外框的 --crepe-color-surface(压过代码编辑器外观的 --md-surface)', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'const a = 1;', extensions: [lineNumbers(), markdownCodeBlockTheme] }),
    });
    try {
      const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters')!;
      expect(getComputedStyle(view.dom).backgroundColor).toBe('var(--crepe-color-surface)');
      expect(getComputedStyle(gutters).backgroundColor).toBe('var(--crepe-color-surface)');
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe('行号栏最小宽度(VSCode editor.lineNumbersMinChars 默认 5)', () => {
  const minWidthOf = (view: EditorView) =>
    getComputedStyle(view.dom.querySelector<HTMLElement>('.cm-lineNumbers .cm-gutterElement')!).minWidth;

  it('代码编辑器(含 Markdown 源码):行号元素至少 5 位数字宽 + 左右内边距(按 ch,随字体 / 缩放)', async () => {
    expect(minWidthOf(await mount('dark'))).toBe('calc(5ch + 8px)');
    cleanup();
    expect(minWidthOf(await mount('light', 'README.md', '# a\n'))).toBe('calc(5ch + 8px)');
  });

  it('冲突比较 / 搜索编辑器共用的行布局主题同样', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: 'a\nb', extensions: [lineNumbers(), EDITOR_LINE_LAYOUT_THEME] }),
    });
    try {
      expect(minWidthOf(view)).toBe('calc(5ch + 8px)');
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe('未获焦选区(VSCode editor.inactiveSelectionBackground)', () => {
  /**
   * 本编辑器主题(编辑器根上的 ͼ 类)里选择器 = `.<主题类><rest>` 的规则的声明。jsdom 的计算样式不按优先级层叠,
   * 故直接读规则(真实层叠见 e2e editor-inactive-selection)。
   */
  function themeDeclarations(view: EditorView, rest: string): string[] {
    const classes = [...view.dom.classList].filter((c) => c.startsWith('ͼ'));
    const out: string[] = [];
    for (const m of injectedCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
      if (selectors.some((s) => classes.some((c) => s === `.${c}${rest}`))) out.push(m[2]!);
    }
    return out;
  }

  it.each(['dark', 'light'] as const)('%s:获焦取 --md-editor-selection,未获焦取更淡的 --md-editor-selection-inactive', async (theme) => {
    const view = await mount(theme);
    const focused = themeDeclarations(view, '.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground');
    const unfocused = themeDeclarations(view, ' .cm-selectionBackground');
    expect(focused.join()).toMatch(/background-color: var\(--md-editor-selection\)/);
    expect(focused.join()).not.toContain('inactive');
    expect(unfocused.join()).toMatch(/background-color: var\(--md-editor-selection-inactive\)/);
    expect(unfocused.join()).not.toMatch(/var\(--md-editor-selection\)/);
  });

  it('四套主题都给值:未获焦 = 选区色同色、透明度 × 0.5(高对比度深 × 0.7,同 VSCode 默认)', () => {
    const css = readFileSync(join(__dirname, '../../styles/theme.css'), 'utf-8');
    const rgba = (body: string, name: string) => {
      const m = body.match(new RegExp(`${name}:\\s*rgba\\((\\d+), (\\d+), (\\d+), ([\\d.]+)\\);`));
      if (!m) throw new Error(`missing ${name}`);
      return m.slice(1).map(Number);
    };
    for (const [sel, factor] of [[':root', 0.5], ['.dark', 0.5], ['.hc-black', 0.7], ['.hc-light', 0.5]] as const) {
      const body = css.match(new RegExp(`(?:^|\\n)${sel.replace('.', '\\.')}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      const active = rgba(body, '--md-editor-selection');
      const inactive = rgba(body, '--md-editor-selection-inactive');
      expect(inactive.slice(0, 3), sel).toEqual(active.slice(0, 3));
      expect(inactive[3], sel).toBeCloseTo(active[3]! * factor, 5);
    }
  });
});
