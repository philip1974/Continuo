// Milkdown(Crepe)样式覆写的声明契约。jsdom 不做层叠计算,真实计算样式见 tests/e2e/markdown-editor-style.spec.ts。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../_helpers/contrast';

// Windows 检出可能是 CRLF(core.autocrlf):统一换行,多行选择器按 `\n` 比对
const css = readFileSync(join(process.cwd(), 'src/styles/milkdown-font-override.css'), 'utf-8')
  .replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** 选择器恰为 `selector` 的规则块内容(多个同名块拼接)。 */
function block(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const sel = m[1]!.trim();
    if (sel === selector) out.push(m[2]!);
  }
  return out.join('\n');
}

describe('Milkdown 样式覆写', () => {
  it('字体与阴影变量接项目 token', () => {
    const root = block('.milkdown');
    expect(root).toMatch(/--crepe-font-default:\s*var\(--wm-font-sans\)/);
    expect(root).toMatch(/--crepe-font-title:\s*var\(--wm-font-sans\)/);
    expect(root).toMatch(/--crepe-font-code:\s*var\(--wm-editor-font-family, var\(--wm-font-mono\)\)/);
    expect(root).toMatch(/--crepe-shadow-1:\s*var\(--wm-shadow-popover\)/);
    expect(root).toMatch(/--crepe-shadow-2:\s*var\(--wm-shadow-popover\)/);
  });

  it('公式原文(待渲染)与 KaTeX 错误原文同代码字体跟随 editor.fontFamily,不用 Tailwind 默认 --font-mono', () => {
    expect(css).not.toMatch(/--font-mono\b/);
    const code = /font-family:\s*var\(--wm-editor-font-family, var\(--wm-font-mono\)\)/;
    expect(block(".milkdown .ProseMirror span[data-type='math_inline'].continuo-math-pending,\n.milkdown .continuo-math-pending")).toMatch(code);
    expect(block('.milkdown .katex-error')).toMatch(code);
  });

  it('只读预览不画 Crepe 虚拟光标(预览获焦也不闪);编辑模式不受影响', () => {
    expect(block(".milkdown .ProseMirror[contenteditable='false'] .prosemirror-virtual-cursor")).toMatch(/display:\s*none/);
    expect(block('.milkdown .ProseMirror .prosemirror-virtual-cursor')).not.toMatch(/display:\s*none/);
  });

  it('字号继承外层容器(editor.fontSize),不被 Crepe 的 --crepe-base-font-size 写死', () => {
    expect(block('.milkdown')).toMatch(/(^|[\s;])font-size:\s*inherit/);
  });

  it('Crepe 内部按 --crepe-base-font-size 算字号的部件(代码块占位层等)也跟随外层容器给的字号', () => {
    expect(block('.milkdown')).toMatch(/--crepe-base-font-size:\s*inherit/);
  });

  // 第 215 轮 A1-3:左内边距另有下限 = 最长序号向左伸出的量(milkdown-list-lead 写 --continuo-list-label-chars;没有有序列表时为 0,不变)
  const labelRoom = String.raw`calc\(var\(--continuo-list-label-chars, 0\) \* 0\.65em - 24px\)`;

  it('正文内边距随宽度收缩,宽屏封顶原值;左侧下限容纳块手柄(2×32px 按钮 + 2px 间距 + 16px 偏移 = 82px)与最长序号', () => {
    const m = new RegExp(
      String.raw`padding:\s*clamp\(16px,\s*[\d.]+%,\s*60px\)\s+clamp\(16px,\s*[\d.]+%,\s*120px\)\s+clamp\(16px,\s*[\d.]+%,\s*60px\)\s+max\(clamp\((\d+)px,\s*[\d.]+%,\s*120px\),\s*${labelRoom}\)`,
    ).exec(block('.milkdown .ProseMirror'));
    expect(m, '缺少四值 padding(上 右 下 左)').not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(82);
  });

  it('只读(Preview,无块手柄)左内边距不必为手柄留位,仍容纳最长序号', () => {
    expect(block(".milkdown .ProseMirror[contenteditable='false']")).toMatch(
      new RegExp(String.raw`padding-left:\s*max\(clamp\(16px,\s*[\d.]+%,\s*120px\),\s*${labelRoom}\)`),
    );
  });

  it('表格按内容分配列宽', () => {
    expect(block('.milkdown .ProseMirror table')).toMatch(/table-layout:\s*auto/);
  });

  // Crepe 列表序号 / 圆点盒固定 32px(= 16px 段落的 1.5 行高 + 上下 4px),其它字号下与首行文字错位(13px 时低约 2px)。
  it('列表序号盒高度与行高跟随段落(1.5em 行高 + 上下 4px),任意字号下与首行文字对齐', () => {
    const wrapper = block('.milkdown .milkdown-list-item-block li .label-wrapper');
    const label = block('.milkdown .milkdown-list-item-block li .label-wrapper .label');
    expect(wrapper).toMatch(/height:\s*calc\(1\.5em \+ 8px\)/);
    expect(label).toMatch(/height:\s*calc\(1\.5em \+ 8px\)/);
    expect(label).toMatch(/line-height:\s*1\.5(;|\s|$)/);
  });

  // 第 214 轮 B2:序号盒宽固定 24px,`123456.` 盖住正文
  it('序号放不下 24px 时向左伸出(盒宽至少 24px、按内容增长、不被压缩),正文列不动', () => {
    expect(block('.milkdown .milkdown-list-item-block li .label-wrapper')).toMatch(/justify-content:\s*flex-end/);
    const label = block('.milkdown .milkdown-list-item-block li .label-wrapper .label');
    expect(label).toMatch(/min-width:\s*24px/);
    expect(label).toMatch(/(^|[\s;])width:\s*max-content/);
    expect(label).toMatch(/flex-shrink:\s*0/);
  });

  // 第 214 轮 B1:首块不是段落的列表项,schema 补的空段落(milkdown-list-lead 加类)不显示,标记下移到首块首行。
  // 第 215 轮 A1:编辑模式隐藏后光标 / 点击进不去这一行 → 只在只读预览隐藏、下移;编辑模式照常显示,标记对齐这行空行
  it('列表项首块前补的空段落只在只读预览不显示;标记按首块类型(标题 / 引用 / 代码块)下移也只在预览', () => {
    const rules = new Map<string, string>();
    const re = /([^{}]+)\{([^{}]*)\}/g;
    for (let m = re.exec(css); m; m = re.exec(css)) rules.set(m[1]!.replace(/\s+/g, ' ').trim(), m[2]!);
    const ro = ".milkdown .ProseMirror[contenteditable='false']";
    expect(rules.get(`${ro} .milkdown-list-item-block li .content-dom > p.continuo-list-lead-empty`)).toMatch(/display:\s*none/);
    // 不带只读前缀的规则一条都不能碰这个类(编辑模式不隐藏、标记不下移)
    for (const sel of rules.keys()) if (sel.includes('continuo-list-lead-empty')) expect(sel.startsWith(`${ro} `), sel).toBe(true);
    const lead = (first: string): string | undefined =>
      rules.get(`${ro} .milkdown-list-item-block li:has(> .children > .content-dom > .continuo-list-lead-empty + ${first}) > .label-wrapper`);
    const expected: Record<string, RegExp> = {
      h1: /margin-top:\s*calc\(30px \+ 0\.8125em\)/,
      h2: /margin-top:\s*calc\(26px \+ 0\.625em\)/,
      h3: /margin-top:\s*calc\(22px \+ 0\.5em\)/,
      h4: /margin-top:\s*calc\(18px \+ 0\.375em\)/,
      h5: /margin-top:\s*calc\(14px \+ 0\.25em\)/,
      h6: /margin-top:\s*calc\(14px \+ 0\.125em\)/,
      blockquote: /margin-top:\s*4px/,
      '.milkdown-code-block': /margin-top:\s*calc\(36px - 0\.0625em\)/,
    };
    for (const [first, value] of Object.entries(expected)) expect(lead(first), first).toMatch(value);
  });

  // WCAG 2.4.7:Crepe 代码块工具条(语言按钮 / 复制)只在 :hover 时 opacity 1,Tab 到时看不见也没有焦点轮廓。
  describe('代码块工具条键盘可见(WCAG 2.4.7)', () => {
    /** 选择器列表含 `selector` 的所有规则块内容。 */
    function blocksWith(selector: string): string {
      const out: string[] = [];
      const re = /([^{}]+)\{([^{}]*)\}/g;
      for (let m = re.exec(css); m; m = re.exec(css)) {
        if (m[1]!.split(',').map((x) => x.trim()).includes(selector)) out.push(m[2]!);
      }
      return out.join('\n');
    }

    it('只读预览不显示语言按钮(只读下不能改语言,Tab 不再停在看不见的按钮上)', () => {
      expect(
        blocksWith(".milkdown .ProseMirror[contenteditable='false'] .milkdown-code-block .tools .language-button"),
      ).toMatch(/display:\s*none/);
    });

    it('代码块内有焦点或按钮键盘聚焦时工具条按钮显示(opacity 1)', () => {
      for (const sel of [
        '.milkdown .milkdown-code-block:focus-within .tools .language-button',
        '.milkdown .milkdown-code-block:focus-within .tools .tools-button-group > button',
        '.milkdown .milkdown-code-block .tools .language-button:focus-visible',
        '.milkdown .milkdown-code-block .tools .tools-button-group > button:focus-visible',
      ]) {
        expect(blocksWith(sel), sel).toMatch(/opacity:\s*1/);
      }
    });

    it('按钮键盘聚焦有焦点环(focus-ring token)', () => {
      for (const sel of [
        '.milkdown .milkdown-code-block .tools .language-button:focus-visible',
        '.milkdown .milkdown-code-block .tools .tools-button-group > button:focus-visible',
      ]) {
        expect(blocksWith(sel), sel).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
      }
    });
  });

  // Crepe reset `.milkdown :focus-visible { outline: none }` 盖过全局焦点环:预览里 Tab 到链接 / 宽表格看不见焦点。
  // 第 242 轮 A1:代码块 ⇧⌘M 诊断列表(ul[tabindex=0])由 code-editor-theme 画 1px 内嵌焦点环,这条外扩规则(特异性更高)须排除它,
  // 否则键盘回到列表时焦点环画到外侧(offset 1px),与普通代码编辑器(-1px)不一致。排除放在 :where() 里不加特异性(0,5,0),
  // 高对比度 high-contrast.css 的 2px 规则(0,6,0)仍盖过它。
  // 第 243 轮 A1:排除扩大到代码块里 CodeMirror 面板(.cm-panel)内全部元素——面板按钮(诊断 ×、查找 / 替换按钮)的 2px 焦点环
  // 同样由 code-editor-theme 画,此前被这条 1px 规则盖过,比代码编辑器细。
  it('正文里可 Tab 到的链接 / 按钮 / tabindex 元素与宽表格滚动容器有焦点环(focus-ring token);编辑区根不在内', () => {
    const inline = block(
      ".milkdown .ProseMirror :is(a[href], button, [tabindex]:not([tabindex='-1'])):where(:not(.cm-panel *)):focus-visible",
    );
    expect(inline).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
    expect(inline).toMatch(/outline-offset:\s*1px/);
    expect(block('.milkdown .ProseMirror .table-wrapper:focus-visible')).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
    expect(block(':root:is(.hc-black, .hc-light) .milkdown .ProseMirror .table-wrapper:focus-visible')).toMatch(/outline-width:\s*2px/);
    expect(css).not.toMatch(/\.ProseMirror:focus-visible\s*\{[^}]*outline:\s*1px/);
  });

  // 第 238 轮 B 组 1:正文选区用 Crepe 的 --crepe-color-selected(surface-container-highest),深色下几乎看不见,且与源码模式 /
  // 代码块(CodeMirror 选区 --md-editor-selection,失焦 -inactive)不一致。只改正文 ::selection,变量本身(块菜单 / 引用竖条)不动。
  it('正文文字选区同代码编辑器:获焦 --md-editor-selection、失焦 --md-editor-selection-inactive;--crepe-color-selected 不变', () => {
    expect(block('.milkdown .ProseMirror *::selection')).toMatch(/background(-color)?:\s*var\(--md-editor-selection-inactive\)/);
    expect(block('.milkdown .ProseMirror.ProseMirror-focused *::selection')).toMatch(
      /background(-color)?:\s*var\(--md-editor-selection\)/,
    );
    expect(block('.milkdown')).toMatch(/--crepe-color-selected:\s*var\(--md-surface-container-highest\)/);
    // 高对比度不另盖一条恒为获焦色的规则(否则失焦也是获焦色,与代码编辑器不一致);HC 取值由 theme.css 的 HC token 给
    const hc = readFileSync(join(process.cwd(), 'src/styles/high-contrast.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(hc).not.toMatch(/\.milkdown[^{}]*::selection/);
  });

  // 第 239 轮 A1-1:上面的获焦规则与 Crepe 的「选区透明」规则同特异性(0,3,1)且后加载,节点选中 / 拖动块 / 选中单元格时又画出
  // 原生选区;ProseMirror-hideselection(ProseMirror 自己画选区时)同样不能画。透明规则须写在获焦规则之后(同特异性后者胜)。
  it('节点选中 / 拖动块 / 选中单元格 / hideselection 时正文 ::selection 透明,且在获焦选区规则之后', () => {
    const rules: { selectors: string[]; body: string }[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    for (let m = re.exec(css); m; m = re.exec(css)) rules.push({ selectors: m[1]!.split(',').map((s) => s.trim()), body: m[2]! });
    const at = (sel: string): number => rules.findIndex((r) => r.selectors.includes(sel));
    const focused = at('.milkdown .ProseMirror.ProseMirror-focused *::selection');
    expect(focused).toBeGreaterThanOrEqual(0);
    for (const sel of [
      '.milkdown .ProseMirror.ProseMirror-hideselection *::selection',
      '.milkdown .ProseMirror .ProseMirror-selectednode::selection',
      '.milkdown .ProseMirror .ProseMirror-selectednode ::selection',
      ".milkdown .ProseMirror[data-dragging='true'] *::selection",
      '.milkdown .milkdown-table-block .selectedCell ::selection',
    ]) {
      const i = at(sel);
      expect(i, sel).toBeGreaterThan(focused);
      expect(rules[i]!.body, sel).toMatch(/background(-color)?:\s*transparent/);
    }
  });
});

// Crepe 的斜杠菜单分组标题 / 代码块预览标签用 on-surface 混 40% 透明:亮色 4.27:1、高对比度浅色 4.03:1(< 4.5)。
describe('小号次要文字对比度(斜杠菜单分组标题、代码块预览标签)', () => {
  const TOKENS = readFileSync(join(process.cwd(), 'src/styles/design-tokens.css'), 'utf-8');
  const palette = (selector: string): Record<string, string> => {
    const body = TOKENS.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
    return Object.fromEntries([...body.matchAll(/(--md-[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
  };
  // 文本 ≥ 4.5;高对比度主题按 README 目标 ≥ 7(high-contrast-theme「3. 色板」)
  const THEMES = [
    [':root', 4.5],
    ['.dark', 4.5],
    ['.hc-black', 7],
    ['.hc-light', 7],
  ] as const;
  // 斜杠菜单底 = --crepe-color-surface(surface-container);代码块底同;另查 low / high 两级(浮层或代码块所在层不同时)
  const BACKGROUNDS = ['surface-container-low', 'surface-container', 'surface-container-high'];

  it.each([
    '.milkdown .milkdown-slash-menu .menu-groups .menu-group h6',
    '.milkdown .milkdown-code-block .preview-panel .preview-label',
  ])('%s:不透明语义 token,四主题达标', (sel) => {
    const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1]!.split(',').map((x) => x.trim()).includes(sel))
      .map((m) => m[2]!)
      .join('\n');
    const color = /(?:^|[\s;])color:\s*var\((--md-[a-z0-9-]+)\)/.exec(bodies)?.[1];
    expect(color, `${sel} 缺少 color: var(--md-*) 覆写`).toBeDefined();
    for (const [theme, min] of THEMES) {
      const p = palette(theme);
      for (const bg of BACKGROUNDS) {
        expect(contrastRatio(p[color!]!, p[`--md-${bg}`]!), `${theme} ${color} on ${bg}`).toBeGreaterThanOrEqual(min);
      }
    }
  });
});
