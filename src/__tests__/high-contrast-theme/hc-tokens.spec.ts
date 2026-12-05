// BDD: high-contrast-theme —— 高对比度两套色板的对比度契约、默认主题输入框边界、HC 专有边框规则的作用域、终端 / 窗口底色。
// 见同目录 README「3. 色板」「4. HC 专有边框」。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, over, toHex } from '../_helpers/contrast';
import { WINDOW_BACKGROUND_COLORS } from '../../../electron/shared/window-background';

const read = (rel: string): string => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');
const TOKENS = read('styles/design-tokens.css');
const THEME = read('styles/theme.css');
const HC_CSS = read('styles/high-contrast.css');

function block(css: string, selector: ':root' | '.dark' | '.hc-black' | '.hc-light'): string {
  const esc = selector.replace('.', '\\.');
  return css.match(new RegExp(`(?:^|\\n)${esc}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
}

/** 某主题的完整 --md-* 取值(design-tokens.css 色板 + theme.css 自有槽位)。 */
function palette(selector: ':root' | '.dark' | '.hc-black' | '.hc-light'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const css of [TOKENS, THEME]) {
    for (const m of block(css, selector).matchAll(/(--md-[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

const HC = {
  hcDark: palette('.hc-black'),
  hcLight: palette('.hc-light'),
} as const;

const tok = (p: Record<string, string>, name: string): string => {
  const v = p[`--md-${name}`];
  if (v === undefined) throw new Error(`missing --md-${name}`);
  return v;
};

/** HC 下文字会落在的底色:画布 / 面板 / 悬停 / 最高容器 + 编辑器调试执行行底 + 编辑器选区底。 */
function textBackgrounds(p: Record<string, string>): Record<string, string> {
  const surface = tok(p, 'surface');
  return {
    surface,
    'surface-container-low': tok(p, 'surface-container-low'),
    'surface-container': tok(p, 'surface-container'),
    'surface-container-high': tok(p, 'surface-container-high'),
    'surface-container-highest': tok(p, 'surface-container-highest'),
    'state-hover@surface': toHex(over(tok(p, 'state-hover'), surface)),
    'debug-exec-line@surface': toHex(over(tok(p, 'debug-exec-line'), surface)),
    'editor-selection@surface': toHex(over(tok(p, 'editor-selection'), surface)),
  };
}

const TEXT_TOKENS = [
  'on-surface',
  'on-surface-variant',
  'fg-dim',
  'outline',
  'primary',
  'list-highlight',
  'error',
  'warning',
  'success',
  'info',
  'rating',
  'git-modified',
  'git-added',
  'git-untracked',
  'git-deleted',
  'git-conflict',
  'git-ignored',
  'git-submodule',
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

const UI_TOKENS = [
  'contrast-border',
  'contrast-active-border',
  'focus-ring',
  'outline-variant',
  'outline',
  'primary',
  'debug-breakpoint',
  'debug-exec-marker',
  'indent-guide',
  'indent-guide-active',
  'color-decorator-border',
];

describe('高对比度色板:文字 ≥ 7:1', () => {
  for (const [theme, p] of Object.entries(HC)) {
    for (const name of TEXT_TOKENS) {
      it(`${theme}:--md-${name} 对全部 HC 文字承载面 ≥ 7`, () => {
        for (const [bgName, bg] of Object.entries(textBackgrounds(p))) {
          expect(contrastRatio(tok(p, name), bg), `${theme} ${name} on ${bgName}`).toBeGreaterThanOrEqual(7);
        }
      });
    }

    it(`${theme}:on-* 对各自容器 / 填充 ≥ 7`, () => {
      for (const [fg, bg] of [
        ['on-primary', 'primary'],
        ['on-primary-container', 'primary-container'],
        ['on-secondary-container', 'secondary-container'],
        ['on-tertiary-container', 'tertiary-container'],
        ['on-error-container', 'error-container'],
        ['on-warning-container', 'warning-container'],
        ['on-success-container', 'success-container'],
        ['on-info-container', 'info-container'],
      ] as const) {
        expect(contrastRatio(tok(p, fg), tok(p, bg)), `${theme} ${fg}/${bg}`).toBeGreaterThanOrEqual(7);
      }
    });
  }
});

describe('高对比度色板:UI 边界 ≥ 3:1', () => {
  for (const [theme, p] of Object.entries(HC)) {
    it(`${theme}:边框 / 焦点 / 调试标记 / 缩进参考线对 surface 阶梯 ≥ 3`, () => {
      const ladder = ['surface', 'surface-container-low', 'surface-container', 'surface-container-high', 'surface-container-highest'];
      for (const name of UI_TOKENS) {
        for (const bg of ladder) {
          expect(contrastRatio(tok(p, name), tok(p, bg)), `${theme} ${name} on ${bg}`).toBeGreaterThanOrEqual(3);
        }
      }
    });

    it(`${theme}:按 VSCode 取 contrastBorder / contrastActiveBorder / focusBorder`, () => {
      const expected =
        theme === 'hcDark'
          ? { border: '#6fc3df', active: '#f38518', focus: '#f38518' }
          : { border: '#0f4a85', active: '#006bbd', focus: '#006bbd' };
      expect(tok(p, 'contrast-border')).toBe(expected.border);
      expect(tok(p, 'contrast-active-border')).toBe(expected.active);
      expect(tok(p, 'focus-ring')).toBe(expected.focus);
      // 全部 border-line 分隔线 = contrastBorder(panel.border / sideBar.border / editorGroup.border …)
      expect(tok(p, 'outline-variant')).toBe(expected.border);
    });
  }

  it('亮 / 暗主题的 contrast-border / contrast-active-border 为透明(VSCode null)', () => {
    for (const sel of [':root', '.dark'] as const) {
      const p = palette(sel);
      expect(tok(p, 'contrast-border'), sel).toBe('transparent');
      expect(tok(p, 'contrast-active-border'), sel).toBe('transparent');
    }
  });

  it('已折叠首行底色 editor-fold-background:HC 两套为透明(VSCode editor.foldBackground hcDark / hcLight = null),亮 / 暗为选区色 30% 透明度', () => {
    for (const sel of ['.hc-black', '.hc-light'] as const) expect(tok(palette(sel), 'editor-fold-background'), sel).toBe('transparent');
    for (const sel of [':root', '.dark'] as const) {
      const p = palette(sel);
      const alpha = (v: string) => Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(v)?.[1]);
      expect(alpha(tok(p, 'editor-fold-background')), sel).toBeCloseTo(alpha(tok(p, 'editor-selection')) * 0.3, 4);
    }
  });

  it('分隔条悬停色 sash-hover:HC 两套 = 不透明 focus-ring(VSCode sash.hoverBorder = focusBorder;≥ 3:1 见上),亮 / 暗 = primary 40%;dock 与侧栏分隔条共用', () => {
    for (const sel of ['.hc-black', '.hc-light'] as const) expect(tok(palette(sel), 'sash-hover'), sel).toBe('var(--md-focus-ring)');
    for (const sel of [':root', '.dark'] as const) {
      expect(tok(palette(sel), 'sash-hover'), sel).toBe('color-mix(in oklab, var(--md-primary) 40%, transparent)');
    }
    expect(THEME).toMatch(/--color-sash-hover: var\(--md-sash-hover\);/);
    expect(read('styles/dockview.css')).toMatch(/--dv-active-sash-color: var\(--md-sash-hover\);/);
    expect(read('shell/ExplorerSidebar.tsx')).toContain('hover:bg-sash-hover');
  });
});

describe('默认两主题:输入框 / 分段控件外框 ≥ 3:1', () => {
  it('Input / SegmentedControl / CodeMirror 查找框描边用 --md-outline(不是分隔线 outline-variant)', () => {
    expect(read('design/Input.css')).toMatch(/\.wm-input \{[^}]*border: 1px solid var\(--md-outline\);/);
    expect(read('design/SegmentedControl.css')).toMatch(/\.wm-segmented \{[^}]*border: 1px solid var\(--md-outline\);/);
    expect(read('panels/Editor/code-editor-theme.ts')).toMatch(/'\.cm-textfield': \{[^}]*border: '1px solid var\(--md-outline\)'/);
  });

  for (const sel of [':root', '.dark'] as const) {
    it(`${sel}:--md-outline 对输入框底(container-low / container)与周围(surface)≥ 3`, () => {
      const p = palette(sel);
      for (const bg of ['surface', 'surface-container-low', 'surface-container']) {
        expect(contrastRatio(tok(p, 'outline'), tok(p, bg)), `${sel} outline on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

// 通知 toast 底色是各等级的 *-container(暗色 error / warning / info / success 容器色较深),通用焦点蓝 --md-focus-ring
// 落在上面只有约 2.8:1(< WCAG 1.4.11 的 3:1)。toast 内(× 与操作按钮)的焦点环改用该等级的前景色 --md-<level>
//(与 toast 描边、图标同色,MD3 保证对其 container 可读);HC 下 high-contrast.css 的 2px focusBorder 规则特异性更高、
// 照常生效,两种颜色对 toast 底都须 ≥ 3:1。
describe('通知 toast 内焦点环 ≥ 3:1(四主题 × 四等级)', () => {
  const TOAST_CSS = read('notifications/Toast.css');
  const LEVELS = ['error', 'warning', 'info', 'success'] as const;

  it('Toast.css:各等级设 --toast-level = --md-<level>;toast 内 :focus-visible 轮廓色用 --toast-level', () => {
    for (const level of LEVELS) {
      const body = TOAST_CSS.match(new RegExp(`\\.toast--${level}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      expect(body, level).toMatch(new RegExp(`--toast-level:\\s*var\\(--md-${level}\\)`));
      expect(body, level).toMatch(new RegExp(`background:\\s*var\\(--md-${level}-container\\)`));
    }
    expect(TOAST_CSS).toMatch(/\.toast :focus-visible\s*\{[^}]*outline-color:\s*var\(--toast-level\)/);
    expect(TOAST_CSS).not.toMatch(/outline:[^;]*var\(--md-focus-ring\)/);
  });

  for (const sel of [':root', '.dark', '.hc-black', '.hc-light'] as const) {
    it(`${sel}:四种等级 toast 的焦点环颜色对 toast 底 ≥ 3`, () => {
      const p = palette(sel);
      for (const level of LEVELS) {
        const bg = tok(p, `${level}-container`);
        expect(contrastRatio(tok(p, level), bg), `${sel} ${level} ring on ${level}-container`).toBeGreaterThanOrEqual(3);
        if (sel === '.hc-black' || sel === '.hc-light') {
          expect(contrastRatio(tok(p, 'focus-ring'), bg), `${sel} focus-ring on ${level}-container`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }
});

// 实心填充控件(主按钮 / 开关打开 / 已勾选复选框 = --md-primary 填充)的焦点环:环色对填充 ≥ 3:1,否则环必须画在外侧
//(outline-offset ≥ 2px,落在 surface 上,对 surface ≥ 3:1 由上面的 UI 边界用例守护)。
describe('高对比度:焦点色对实心填充 ≥ 3:1 或环在外侧', () => {
  const css = HC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const offsetFor = (needle: string): number => {
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      (m) =>
        m[1]!.includes(needle) &&
        m[1]!.includes(':focus-visible') &&
        !m[1]!.includes(':not(:focus-visible)') &&
        !/:not\([^)]*\.wm-button/.test(m[1]!) &&
        /outline-offset/.test(m[2]!),
    );
    return Number(rule?.[2]!.match(/outline-offset:\s*(-?\d+)px/)?.[1] ?? -Infinity);
  };
  for (const [theme, p] of Object.entries(HC)) {
    it(`${theme}:focus-ring 对 primary 填充不足 3:1 时,主按钮 / 开关 / 复选框 / 单选框焦点环在外侧`, () => {
      if (contrastRatio(tok(p, 'focus-ring'), tok(p, 'primary')) >= 3) return;
      for (const needle of ['.wm-button', '.wm-switch', 'input[type="checkbox"]', 'input[type="radio"]']) {
        expect(offsetFor(needle), `${theme} ${needle}`).toBeGreaterThanOrEqual(2);
      }
    });
  }
});

// 选中 / 悬停轮廓(contrastActiveBorder)落在实心 primary 填充上(市场选中标签、主按钮 / outlined 按钮悬停、已打开开关悬停):
// 对填充不足 3:1 时轮廓必须画在外侧(offset ≥ 0,落在背景上;contrastActiveBorder 对 surface ≥ 3:1 由 UI 边界用例守护)。
describe('高对比度:选中 / 悬停轮廓对实心填充 ≥ 3:1 或画在外侧', () => {
  const css = HC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    (m) => m[1]!.includes('button.bg-accent') && m[1]!.includes('[aria-pressed="true"]') && m[1]!.includes(':hover'),
  );
  const offset = Number(rule?.[2]!.match(/outline-offset:\s*(-?\d+)px/)?.[1] ?? -Infinity);
  for (const [theme, p] of Object.entries(HC)) {
    it(`${theme}:contrastActiveBorder 对 primary 填充不足 3:1 时,实心填充的选中 / 悬停轮廓在外侧`, () => {
      if (contrastRatio(tok(p, 'contrast-active-border'), tok(p, 'primary')) >= 3) return;
      expect(offset, theme).toBeGreaterThanOrEqual(0);
    });
  }
});

describe('HC 专有边框规则(high-contrast.css)', () => {
  const rules = [...HC_CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1]!.trim());

  it('tailwind.css 在 forced-colors.css 之后引入(未分层)', () => {
    const entry = read('styles/tailwind.css');
    expect(entry).toMatch(/@import "\.\/forced-colors\.css";\s*\n@import "\.\/high-contrast\.css";/);
  });

  it('每条规则的每个选择器都限定在 :root:is(.hc-black, .hc-light) 下(亮 / 暗主题零影响)', () => {
    expect(rules.length).toBeGreaterThan(10);
    for (const selectorList of rules) {
      // 逗号只在顶层分割(:is / :where / :not 括号内的逗号不算)
      let depth = 0;
      let cur = '';
      const parts: string[] = [];
      for (const ch of selectorList) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
          parts.push(cur.trim());
          cur = '';
        } else cur += ch;
      }
      parts.push(cur.trim());
      for (const sel of parts) expect(sel.startsWith(':root:is(.hc-black, .hc-light)'), sel).toBe(true);
    }
  });

  it('覆盖 VSCode HC 的关键边框:控件 / 对话框 / tab / 选中 / 悬停 / 焦点 / 链接 / 编辑器', () => {
    const all = rules.join('\n');
    for (const needle of [
      '.wm-input',
      '.wm-segmented',
      '.wm-button',
      '.wm-modal-content',
      '.toast',
      '.dv-tab',
      '.dv-inactive-group',
      '[aria-selected="true"]',
      '[data-highlighted]',
      ':hover',
      ':focus-visible',
      'a[href]',
      '.cm-activeLine',
      '.cm-activeLineGutter',
      '.cm-selectionBackground',
      '.cm-searchMatch',
      '.cm-selectionMatch',
      '.cm-matchingBracket',
      '.cm-debug-exec-line',
      '.cm-changedText',
      '.milkdown .ProseMirror a',
      '.co-find-match',
    ]) {
      expect(all, needle).toContain(needle);
    }
  });

  it('查找匹配里的出现处照画点线(第 137 轮 A1:查找词与选区相同时由选区高亮插件不画,不靠 CSS 一律藏掉;光标处单词高亮照常)', () => {
    const css = HC_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/\.cm-searchMatch\s+\.cm-selectionMatch/);
  });
});

describe('底色:窗口 / 终端 = HC 画布色', () => {
  it('WINDOW_BACKGROUND_COLORS.hcDark / hcLight = .hc-black / .hc-light 的 --md-surface', () => {
    expect(WINDOW_BACKGROUND_COLORS.hcDark).toBe(tok(HC.hcDark, 'surface'));
    expect(WINDOW_BACKGROUND_COLORS.hcLight).toBe(tok(HC.hcLight, 'surface'));
  });

  it('终端 HC_DARK_THEME / HC_LIGHT_THEME 的 background = 对应 --md-surface', () => {
    const src = read('panels/Terminal/useTerminal.ts');
    const bg = (name: string): string =>
      src.match(new RegExp(`const ${name}: ITheme = \\{[\\s\\S]*?background: '(#[0-9a-f]{6})'`, 'i'))?.[1] ?? '';
    expect(bg('HC_DARK_THEME')).toBe(tok(HC.hcDark, 'surface'));
    expect(bg('HC_LIGHT_THEME')).toBe(tok(HC.hcLight, 'surface'));
  });
});
