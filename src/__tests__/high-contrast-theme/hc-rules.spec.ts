// BDD: high-contrast-theme —— HC 专有边框规则的具体取值(README「4. HC 专有边框」):对话框 / 工具栏 ghost 按钮边框、
// 当前行与调试执行行 / Milkdown 内嵌代码块、Milkdown 分隔线 / 引用竖条、dock tab 键盘焦点。真实绘制由
// tests/e2e/high-contrast-polish.spec.ts 守护(计算样式 + 像素)。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const HC_CSS = readFileSync(resolve(__dirname, '../../styles/high-contrast.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const PREFIX = ':root:is(.hc-black, .hc-light) ';

/** 顶层逗号分割(括号内的逗号不算)。 */
function splitSelectors(list: string): string[] {
  let depth = 0;
  let cur = '';
  const parts: string[] = [];
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim().replace(/\s+/g, ' '));
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim().replace(/\s+/g, ' '));
  return parts;
}

const RULES = [...HC_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: splitSelectors(m[1]!),
  body: m[2]!.replace(/\s+/g, ' '),
}));

/** 选择器列表里含 PREFIX + sel 的全部规则体。 */
function bodyOf(sel: string): string {
  return RULES.filter((r) => r.selectors.includes(PREFIX + sel))
    .map((r) => r.body)
    .join(' ');
}

describe('HC:对话框 / 工具栏里的 ghost 文字按钮画 contrastBorder(VSCode button.secondaryBorder)', () => {
  it('.wm-modal-content / [role="toolbar"] 内的 ghost 按钮', () => {
    expect(bodyOf(':is(.wm-modal-content, [role="toolbar"]) .wm-button[data-variant="ghost"]')).toMatch(
      /border-color: var\(--md-contrast-border\)/,
    );
  });
  it('其它位置的 ghost(列表项 / 标题栏)不画常驻边框:没有不限上下文的 ghost 边框规则', () => {
    expect(bodyOf('.wm-button[data-variant="ghost"]')).toBe('');
    expect(bodyOf('.wm-button')).toBe('');
  });
});

describe('HC:CodeMirror 当前行', () => {
  it('不给当前行刷透明底(当前行底色规则本身排除 HC,见 code-editor-theme):光标行上的执行行 / 查找范围等整行底色保留', () => {
    for (const r of RULES) {
      if (/background/.test(r.body)) {
        for (const s of r.selectors) expect(/\.cm-activeLine(?![\w-])/.test(s), s).toBe(false);
      }
    }
  });
  it('当前行边框 / 当前行号色按与浅 / 深主题共用的 cm-noActiveLine 条件(Milkdown 代码块失焦 / 只读预览时带该类)', () => {
    // 边框另要求所有选区为空(cm-selectionNotEmpty,VSCode _shouldRenderInContent);当前行号色不看选区
    expect(bodyOf('.cm-editor:not(.cm-noActiveLine):not(.cm-selectionNotEmpty) .cm-activeLine')).toMatch(
      /outline: 1px solid var\(--md-contrast-active-border\)/,
    );
    expect(bodyOf('.cm-editor:not(.cm-noActiveLine) .cm-activeLine')).toBe('');
    expect(bodyOf('.cm-editor:not(.cm-noActiveLine) .cm-activeLineGutter')).toMatch(
      /color: var\(--md-contrast-active-border\)/,
    );
    expect(bodyOf('.cm-editor .cm-activeLine')).toBe('');
    // 没有 HC 单独的一份 Milkdown 条件
    for (const r of RULES) for (const s of r.selectors) expect(s.includes('.milkdown') && s.includes('.cm-activeLine'), s).toBe(false);
  });
});

describe('HC:列表命中字符加下划线(不只靠颜色)', () => {
  it('命令面板 / Quick Open 的 <mark> 与编辑器补全列表的命中字符', () => {
    expect(bodyOf('mark.text-list-highlight')).toMatch(/text-decoration: underline/);
    expect(bodyOf('.cm-editor .cm-tooltip .cm-completionMatchedText')).toMatch(/text-decoration: underline/);
  });
});

describe('HC:Milkdown 分隔线 / 引用', () => {
  it('分隔线用前景色(≥ 3:1),选中用 contrastActiveBorder', () => {
    expect(bodyOf('.milkdown .ProseMirror hr')).toMatch(/background-color: var\(--md-on-surface\)/);
    expect(bodyOf('.milkdown .ProseMirror hr.ProseMirror-selectednode')).toMatch(
      /background-color: var\(--md-contrast-active-border\)/,
    );
  });
  it('引用只有一条竖条:Crepe 的 ::before 改前景色,不再另加 border-left', () => {
    expect(bodyOf('.milkdown .ProseMirror blockquote::before')).toMatch(/background: var\(--md-on-surface\)/);
    expect(bodyOf('.milkdown .ProseMirror blockquote')).not.toMatch(/border-left/);
  });
});

describe('HC:实心填充控件的键盘焦点环画在外侧(VSCode button / checkbox outline-offset: 2px)', () => {
  const SOLID = ['.wm-button', '.wm-switch', 'input[type="checkbox"]', 'input[type="radio"]', 'button.bg-accent'];
  it('主按钮 / 开关 / 复选框 / 单选框 / 实心强调色按钮:2px solid focus-ring,offset 2px', () => {
    const body = bodyOf(`:is(${SOLID.join(', ')}):focus-visible`);
    expect(body).toMatch(/outline: 2px solid var\(--md-focus-ring\)/);
    expect(body).toMatch(/outline-offset: 2px/);
  });
  it('通用内嵌焦点规则排除这些控件(不靠特异性互相覆盖)', () => {
    const inset = RULES.filter((r) => /outline-offset: -2px/.test(r.body) && r.selectors.some((s) => s.endsWith(':focus-visible') && s.includes('input')));
    expect(inset.length).toBe(1);
    for (const sel of SOLID) expect(inset[0]!.selectors[0], sel).toContain(sel);
  });
});

describe('HC:实心填充状态下的选中 / 悬停轮廓画在外侧(contrastActiveBorder 叠 primary 填充不足 3:1)', () => {
  const SOLID_STATE =
    ':is(.wm-button:is([data-variant="primary"], [data-variant="outlined"]), .wm-switch[data-checked="true"], button.bg-accent):is(:hover, [aria-pressed="true"]):not(:focus-visible)';
  // 选择器特异性高于通用选中(0,3,0)/ 悬停(:where,0,2,0)规则,只改 offset(样式 / 颜色仍由它们给);
  // :not(:focus-visible):获焦时不生效,让给外侧 2px 焦点环。
  it('市场选中标签 / 主按钮与 outlined 按钮悬停 / 已打开开关悬停:outline-offset 1px(外侧),获焦时让位', () => {
    expect(bodyOf(SOLID_STATE)).toMatch(/outline-offset: 1px/);
  });
});

describe('HC:Markdown 编辑模式(Crepe)浮层画 contrastBorder(VSCode editorWidget.border / menu.border)', () => {
  // HC 下 --wm-shadow-popover: none(widget.shadow = null),浮层底色同编辑区,只能靠边框与正文区分。
  // 边框画在带底色 / 圆角的那一层(链接气泡 / 输入框是外层定位容器里的 .link-preview / .link-edit)。
  const FLOATS = [
    '.milkdown .milkdown-slash-menu',
    '.milkdown .milkdown-toolbar',
    '.milkdown .milkdown-link-preview > .link-preview',
    '.milkdown .milkdown-link-edit > .link-edit',
    '.milkdown .milkdown-code-block .list-wrapper',
    '.milkdown .milkdown-table-block .cell-handle .button-group',
    '.milkdown .milkdown-latex-inline-edit',
  ];
  it.each(FLOATS)('%s:1px solid --md-contrast-border', (sel) => {
    expect(bodyOf(sel)).toMatch(/border: 1px solid var\(--md-contrast-border\)/);
  });
});

// VSCode multiEditorTabsControl.ts(activeContrastBorder 规则):活动编辑器组的活动 tab 1px solid、其它组的活动 tab 1px dashed,
// 与焦点在不在编辑器无关;HC 下 tab 动作在各组都不变暗(opacity: 1 !important)。
describe('HC:编辑器文件 tab 的活动轮廓按活动编辑器组', () => {
  it('dock 非活动组的 dotted 只作用于 dock tab(.dv-tab 内),不命中编辑器面板里的文件 tab', () => {
    expect(bodyOf('.dockview-theme-abyss .dv-inactive-group .dv-tab [role="tab"][aria-selected="true"]')).toMatch(/outline-style: dotted/);
    for (const r of RULES) {
      for (const s of r.selectors) {
        if (s.includes('.dv-inactive-group') && s.includes('[role="tab"]')) expect(s, s).toMatch(/\.dv-tab \[role="tab"\]/);
      }
    }
  });
  it('非活动编辑器组(TabNav data-unfocused)的活动 tab 1px dashed;活动组沿用选中规则的 solid', () => {
    expect(bodyOf('.wm-tab-nav[data-unfocused="true"] .wm-tab-nav-item[data-active="true"]')).toMatch(/outline-style: dashed/);
  });
  it('tab 关闭 / 未保存动作在非活动组也不变暗', () => {
    expect(bodyOf('.wm-tab-nav-item:is(:hover, [data-active="true"], [data-dirty="true"]) .wm-tab-nav-item__close')).toMatch(/opacity: 1/);
  });
});

describe('HC:dock tab 键盘焦点', () => {
  it('::after 焦点框 2px,内层 role=tab 的选中轮廓让位(不叠双层)', () => {
    expect(bodyOf('.dockview-theme-abyss .dv-tab:has(:focus-visible)::after')).toMatch(/outline-width: 2px !important/);
    expect(bodyOf('.dockview-theme-abyss .dv-tab:has(:focus-visible) [role="tab"]')).toMatch(/outline: none/);
  });
});

describe('HC:dock 放置高亮(VSCode editorDropTarget:2px dashed activeContrastBorder,offset -2px)', () => {
  const read = (rel: string): string => readFileSync(resolve(__dirname, '../../styles', rel), 'utf-8');
  /** theme.css 某主题块里 --md-drop-background 的值。 */
  const dropBackground = (selector: string): string | undefined =>
    read('theme.css')
      .match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1]
      ?.match(/--md-drop-background:\s*([^;]+);/)?.[1];
  it('放置区(.dv-drop-target-selection / 容器式 .dv-drop-target-anchor / 编辑器 tab 栏落点)画 2px dashed contrastActiveBorder 内嵌轮廓', () => {
    for (const sel of ['.dv-drop-target-selection', '.dv-drop-target-anchor', '[data-tab-bar-drop]']) {
      const body = bodyOf(sel);
      expect(body, sel).toMatch(/outline: 2px dashed var\(--md-contrast-active-border\)/);
      expect(body, sel).toMatch(/outline-offset: -2px/);
    }
  });
  it('填充 = --md-drop-background(editorGroup.dropBackground):HC 深无填充(hcDark null)、HC 浅 #0F4A85 50%;亮 / 暗主色 18% 不变', () => {
    expect(read('dockview.css')).toMatch(/--dv-drag-over-background-color: var\(--md-drop-background\);/);
    expect(dropBackground('.hc-black')).toBe('transparent');
    expect(dropBackground('.hc-light')).toBe('rgba(15, 74, 133, 0.5)');
    for (const sel of [':root', '.dark']) {
      expect(dropBackground(sel), sel).toBe('color-mix(in srgb, var(--md-primary) 18%, transparent)');
    }
  });
});

describe('HC:浮在别的底色上的小块标签画 contrastBorder(市场卡片标签、图片查看器信息)', () => {
  it('[data-hc-border] → 1px solid --md-contrast-border', () => {
    expect(bodyOf('[data-hc-border]')).toMatch(/border: 1px solid var\(--md-contrast-border\)/);
  });
  it('市场卡片标签与图片查看器尺寸信息带 data-hc-border', () => {
    const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf-8');
    expect(src('marketplace/MarketplaceTab.tsx')).toMatch(/data-hc-border=""\s+className="rounded bg-panel px-1\.5 py-0\.5 text-fg-muted"/);
    expect(src('panels/Editor/ImageViewer.tsx')).toMatch(/data-hc-border="" className="pointer-events-none absolute bottom-2 right-3 rounded bg-panel/);
  });
});
