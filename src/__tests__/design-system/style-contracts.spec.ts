// @vitest-environment jsdom
// design 组件的样式契约(jsdom 不解析组件 .css,故按源码钉规则):键盘焦点环、state layer 叠加等
// 视觉行为在各组件间须一致。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const css = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

/** 取某选择器(精确匹配,含伪类)对应规则体;多处出现时拼接。 */
function ruleBody(src: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[}\\s,])${esc}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'gm');
  return Array.from(src.matchAll(re), (m) => m[1] ?? '').join('\n');
}

describe('Button 样式契约', () => {
  const BUTTON = css('src/design/Button.css');

  it('键盘焦点:.wm-button:focus-visible 给 2px focus-ring 轮廓(与 IconButton / SegmentedControl / TabNav 一致)', () => {
    const body = ruleBody(BUTTON, '.wm-button:focus-visible');
    expect(body).toMatch(/outline:\s*2px solid var\(--md-focus-ring\)/);
    expect(body).toMatch(/outline-offset:\s*\d+px/);
  });

  it('标签不换行(white-space: nowrap):窄容器里按钮不被挤成逐字竖排、文字不溢出按钮', () => {
    expect(ruleBody(BUTTON, '.wm-button')).toMatch(/white-space:\s*nowrap/);
  });

  it('secondary hover 在原底色上叠加 state layer,不替换成半透明底色(否则 hover 反而变淡)', () => {
    const hover = ruleBody(BUTTON, '.wm-button[data-variant="secondary"]:hover:not(:disabled, [aria-disabled="true"])');
    expect(hover).not.toBe('');
    expect(hover).not.toMatch(/background-color:\s*var\(--md-state-hover\)/);
    expect(hover).toMatch(/background-image:\s*linear-gradient\(var\(--md-state-hover\),\s*var\(--md-state-hover\)\)/);
  });
});

describe('Input 样式契约', () => {
  const INPUT = css('src/design/Input.css');

  // 校验失败(aria-invalid=true,设置页数值越界 / 新建文件名非法等)须有错误色描边(同 VSCode inputValidation.errorBorder),
  // 聚焦时也保持错误色,不被 :focus 的 focus-ring 盖掉;--md-error 在 light / dark 都有取值(tokens.spec 守护)。
  it('aria-invalid=true → --md-error 描边,focus 态仍为错误色', () => {
    expect(ruleBody(INPUT, '.wm-input[aria-invalid="true"]')).toMatch(/border-color:\s*var\(--md-error\)/);
    expect(ruleBody(INPUT, '.wm-input[aria-invalid="true"]:focus')).toMatch(/border-color:\s*var\(--md-error\)/);
  });

  // VSCode 同款:错误描边与焦点提示并存。Input 自身 outline:none,若聚焦只保持同一 1px 错误描边,
  // 聚焦 / 失焦看起来一模一样(键盘用户不知焦点在哪)→ 聚焦时再加 1px 错误色内环,描边加粗成 2px。
  it('aria-invalid=true 聚焦时有额外焦点提示(1px 错误色 box-shadow 加粗),与失焦可区分', () => {
    const focused = ruleBody(INPUT, '.wm-input[aria-invalid="true"]:focus');
    expect(focused).toMatch(/box-shadow:\s*0 0 0 1px var\(--md-error\)/);
    expect(ruleBody(INPUT, '.wm-input[aria-invalid="true"]')).not.toMatch(/box-shadow/);
  });

  it('错误描边规则写在 variant 规则之后(同特异性时后者胜,dark variant 不盖掉错误色)', () => {
    const invalidAt = INPUT.indexOf('.wm-input[aria-invalid="true"]');
    expect(invalidAt).toBeGreaterThan(INPUT.indexOf('.wm-input[data-variant="dark"]'));
    expect(invalidAt).toBeGreaterThan(INPUT.indexOf('.wm-input:focus'));
  });

  // 第 145 轮:数字框(设置页数值项、搜索编辑器上下文行数)的原生 spin 按钮按系统浅色绘制,暗色 / 高对比深色下是白底按钮。
  // VSCode settingsEditor2.css / searchEditor.css 隐藏这两处的 spin 按钮(↑ / ↓ 键仍可增减)。
  it('type=number 隐藏原生 spin 按钮(同 VSCode 设置页 / 搜索编辑器)', () => {
    expect(ruleBody(INPUT, '.wm-input[type="number"]::-webkit-inner-spin-button')).toMatch(/-webkit-appearance:\s*none/);
    expect(ruleBody(INPUT, '.wm-input[type="number"]::-webkit-outer-spin-button')).toMatch(/-webkit-appearance:\s*none/);
    expect(ruleBody(INPUT, '.wm-input[type="number"]')).toMatch(/appearance:\s*textfield/);
  });
});

// 第 145 轮:全应用没有 color-scheme 声明 → 原生控件(未勾选的复选框、数字框 spin 按钮、滚动条角、取色器等)在暗色 / 高对比深色
// 下仍按浅色绘制(亮白方块)。主题根按明暗声明 color-scheme:`.dark`(含 hc-black)= dark,其余(light / hc-light)= light。
// popout 子窗共用同一份样式表与 <html> 主题 class,一并生效。
describe('主题根 color-scheme', () => {
  const THEME = css('src/styles/theme.css');

  it(':root 为 light,:root.dark 为 dark(高对比深色与 .dark 同挂;高对比浅色不挂 .dark)', () => {
    expect(ruleBody(THEME, ':root')).toMatch(/color-scheme:\s*light;/);
    expect(ruleBody(THEME, ':root.dark')).toMatch(/color-scheme:\s*dark;/);
  });
});

// 第 189 轮:全局对所有元素设了 scrollbar-width / scrollbar-color(标准属性),Chromium 121+ 下元素设了其一(非 auto)即忽略整组
// ::-webkit-scrollbar*;原 theme.css 的 10px / 圆角 / 悬停加深与 ScrollArea 的 6px 规则全部失效。保留标准属性(macOS 覆盖式滚动条照常
// 按系统淡入淡出),删除失效的 webkit 规则;ScrollArea 想要的滑块色改用 scrollbar-color。
describe('滚动条', () => {
  const sources = (): string[] =>
    execFileSync('git', ['ls-files', 'src/**/*.css'], { encoding: 'utf8' }).split('\n').filter(Boolean);

  // 第 239 轮:滑块色同终端(VSCode 全局一律 scrollbarSlider.background),只用标准属性、无悬停加深(第 189 轮)不变
  it('全局:所有元素 thin + scrollbar-color(滑块 --md-scrollbar-slider,轨道透明)', () => {
    expect(ruleBody(css('src/styles/theme.css'), '*')).toMatch(
      /scrollbar-width:\s*thin;[\s\S]*scrollbar-color:\s*var\(--md-scrollbar-slider\) transparent;/,
    );
  });

  it('src 下任何 CSS 都不写 ::-webkit-scrollbar*(设了标准属性后整组失效,写了也是死规则)', () => {
    const offenders = sources().filter((f) => /::-webkit-scrollbar/.test(css(f).replace(/\/\*[\s\S]*?\*\//g, '')));
    expect(offenders).toEqual([]);
  });

  it('ScrollArea:不另设滑块色,沿用全局 --md-scrollbar-slider(VSCode 全局一律 scrollbarSlider)', () => {
    expect(ruleBody(css('src/design/ScrollArea.css'), '.wm-scroll-area').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(
      /scrollbar-color/,
    );
  });

  // 第 240 轮 A1-1:dock tab 栏的滚动条是 dockview 自绘的 .dv-scrollbar(悬停 / 滚动时显示),颜色取
  // --dv-scrollbar-background-color,未设时回落 rgba(255,255,255,0.25),亮色白底几乎看不见。--dv-tabs-container-scrollbar-color
  // 只用于 ::-webkit-scrollbar-thumb,全局 scrollbar-color 下整组失效(见上),是死变量。
  it('dockview:自绘滚动条滑块 = --md-scrollbar-slider;不设失效的 --dv-tabs-container-scrollbar-color', () => {
    const body = ruleBody(css('src/styles/dockview.css'), '.dockview-theme-abyss').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(body).toMatch(/--dv-scrollbar-background-color:\s*var\(--md-scrollbar-slider\);/);
    expect(body).not.toMatch(/--dv-tabs-container-scrollbar-color/);
  });
});

describe('SegmentedControl 样式契约', () => {
  const SEG = css('src/design/SegmentedControl.css');

  it('轨道有 1px outline 描边(控件边界 ≥ 3:1,见 high-contrast-theme/),与所在面板区分', () => {
    expect(ruleBody(SEG, '.wm-segmented')).toMatch(/border:\s*1px solid var\(--md-outline\)/);
  });

  // 选中指示须对相邻色(轨道 surface-container-low)≥ 3:1(WCAG 1.4.11):secondary-container 底色本身与轨道
  // 只有 1.85(暗)/ 1.17(亮),故以 1px primary 描边承载指示(10.12 / 5.85),底色 + on-secondary-container 字辅助。
  it('选中项:secondary-container 底 + on-secondary-container 字 + primary 描边', () => {
    const active = ruleBody(SEG, '.wm-segmented-option[data-active="true"]');
    expect(active).toMatch(/background-color:\s*var\(--md-secondary-container\)/);
    expect(active).toMatch(/color:\s*var\(--md-on-secondary-container\)/);
    expect(active).toMatch(/border-color:\s*var\(--md-primary\)/);
    expect(active).not.toMatch(/surface-container-high/);
  });

  it('未选中项保留同宽透明描边,选中切换不抖动布局', () => {
    expect(ruleBody(SEG, '.wm-segmented-option')).toMatch(/border:\s*1px solid transparent/);
  });

  // 窄容器(400 宽窗口的设置页):轨道不超出容器,放不下时选项整项换行;选项文字不逐字折行(此前 flex 收缩把
  // 「跟随系统」压成每字一行),单项仍放不下时省略号截断。
  it('窄容器:轨道 max-width 100% 且选项可整项换行', () => {
    const track = ruleBody(SEG, '.wm-segmented');
    expect(track).toMatch(/max-width:\s*100%/);
    expect(track).toMatch(/flex-wrap:\s*wrap/);
  });

  // 选项是 inline-flex(垂直居中),flex 容器上 text-overflow 不生效 → 文字包一层 .wm-segmented-label 承载截断。
  it('选项可收缩(min-width 0)但文字不折行,放不下时省略号截断', () => {
    expect(ruleBody(SEG, '.wm-segmented-option')).toMatch(/min-width:\s*0/);
    const label = ruleBody(SEG, '.wm-segmented-label');
    expect(label).toMatch(/white-space:\s*nowrap/);
    expect(label).toMatch(/overflow:\s*hidden/);
    expect(label).toMatch(/text-overflow:\s*ellipsis/);
  });
});

describe('MenuItem 样式契约', () => {
  const MENU = css('src/design/MenuItem.css');

  it('Radix 菜单高亮([data-highlighted])与 hover / focus-visible 同为 state-hover 底', () => {
    expect(MENU).toMatch(/\.wm-menu-item\[data-highlighted\]:not\(:disabled\)[^{]*\{[^}]*background-color:\s*var\(--md-state-hover\)/);
  });

  it('trailing 靠右、弱化色', () => {
    const body = ruleBody(MENU, '.wm-menu-item__trailing');
    expect(body).toMatch(/margin-left:\s*auto/);
    expect(body).toMatch(/color:\s*var\(--md-fg-dim\)/);
  });
});

// 浮层(菜单 / 右键菜单 / 终端搜索条 / toast / 模态)阴影统一走 --wm-shadow-popover(Tailwind 侧 shadow-popover),
// 两主题各有取值;Tailwind 默认 shadow / shadow-xl 在暗色底上几乎不可见。
describe('浮层阴影统一 shadow-popover', () => {
  const SHADOW_UTILITY = /(?:^|[^\w-])(shadow(?:-[a-z0-9]+(?:\/\d+)?|-\[[^\]]+\])?)(?=[^\w-]|$)/gm;
  // 菜单浮层外观(右键菜单 / DropdownMenu)收口在 src/lib/menu-surface.ts
  for (const file of ['src/lib/menu-surface.ts', 'src/panels/Terminal/TerminalSearchBar.tsx']) {
    it(`${file} 只用 shadow-popover`, () => {
      const used = Array.from(css(file).matchAll(SHADOW_UTILITY), (m) => m[1]);
      expect(used.length).toBeGreaterThan(0);
      expect(used.filter((u) => u !== 'shadow-popover')).toEqual([]);
    });
  }

  it('菜单组件不自写阴影,都用 menu-surface 的共享外观', () => {
    for (const file of [
      'src/panels/Explorer/ContextMenu.tsx',
      'src/lib/dropdown-menu.tsx',
      'src/lib/TabContextMenu.tsx',
      'src/panels/Terminal/TerminalContextMenu.tsx',
    ]) {
      const src = css(file);
      expect(Array.from(src.matchAll(SHADOW_UTILITY), (m) => m[1]), file).toEqual([]);
      expect(src, file).toMatch(/MENU_SURFACE_CLASS_NAME|CONTEXT_MENU_CONTENT_CLASS_NAME/);
    }
  });

  it('Toast.css 用 var(--wm-shadow-popover),不引用未定义的 --md-shadow-color', () => {
    const toast = css('src/notifications/Toast.css');
    expect(ruleBody(toast, '.toast')).toMatch(/box-shadow:\s*var\(--wm-shadow-popover\)/);
    expect(toast).not.toContain('--md-shadow-color');
  });

  it('Toast 关闭按钮 hover 有 state-hover 背景反馈(不再是 color: currentColor 空操作)', () => {
    const hover = ruleBody(css('src/notifications/Toast.css'), '.toast__dismiss:hover');
    expect(hover).toMatch(/background-color:\s*var\(--md-state-hover\)/);
    expect(hover).not.toMatch(/color:\s*currentColor/);
  });
});

describe('Badge 样式契约', () => {
  const BADGE = css('src/design/Badge.css');

  it('size=xs:矩形小圆角(4px)标签,字号不小于 --wm-text-2xs', () => {
    const xs = ruleBody(BADGE, '.wm-badge[data-size="xs"]');
    expect(xs).toMatch(/border-radius:\s*4px/);
    expect(BADGE).not.toMatch(/font-size:\s*[0-9]px/);
  });

  it('accent-soft:surface-container-high 底 + primary 字 / 描边(与其它 *-soft 同构)', () => {
    const body = ruleBody(BADGE, '.wm-badge[data-variant="accent-soft"]');
    expect(body).toMatch(/background-color:\s*var\(--md-surface-container-high\)/);
    expect(body).toMatch(/color:\s*var\(--md-primary\)/);
    expect(body).toMatch(/border-color:\s*var\(--md-primary\)/);
  });
});

// 小标签(设置项 id / 单位、插件 id、快捷键命令 id、市场 Verified / 维护者 / 新账号)统一 design Badge,
// 不再各自手写 rounded + bg-*/NN + px-1.5 py-0.5 一套;文字最小 text-2xs(10px)。
describe('徽标统一 design Badge', () => {
  const HAND_CHIP = /rounded bg-(?:panel-soft|accent|warning)(?:\/\d+)? px-1(?:\.5)? py-0\.5/;
  for (const file of [
    'src/marketplace/MarketplaceTab.tsx',
    'src/plugins/settings/SettingItemRow.tsx',
    'src/plugins/settings/PluginsTabContent.tsx',
    'src/plugins/settings/KeybindingsTabContent.tsx',
  ]) {
    it(`${file} 不手写徽标,用 <Badge`, () => {
      const src = css(file);
      expect(src).not.toMatch(HAND_CHIP);
      expect(src).toMatch(/<Badge\b/);
    });
  }

  it('src 不出现小于 10px 的任意字号(text-[9px] 等)', () => {
    const files = execFileSync('git', ['ls-files', 'src/*.tsx', 'src/*.ts'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => f !== '' && !f.includes('__tests__'));
    const hits = files.flatMap((f) =>
      (css(f).match(/\btext-\[[0-9](?:\.\d+)?px\]/g) ?? []).map((m) => `${f}: ${m}`),
    );
    expect(hits).toEqual([]);
  });
});

// VSCode src/vs/workbench/browser/parts/editor/media/multieditortabscontrol.css
describe('TabNav 样式契约(编辑器 tab 栏)', () => {
  const SRC = css('src/design/TabNav.css');
  /** 选择器列表里恰有 sel(整项相等,不做后缀匹配)的规则体。 */
  const exactBody = (sel: string): string =>
    Array.from(SRC.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
      .filter((m) => m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).includes(sel))
      .map((m) => m[2]!)
      .join('\n');

  it('tab 宽度同 workbench.editor.tabSizing=fit:120px 起、按内容完整显示,无固定上限(长文件名 / 同名后缀不截断)', () => {
    const body = ruleBody(SRC, '.wm-tab-nav-item');
    expect(body).toMatch(/(?:^|[\s;])width:\s*120px/);
    expect(body).toMatch(/min-width:\s*fit-content/);
    expect(body).toMatch(/flex-shrink:\s*0/);
    expect(body).not.toMatch(/max-width/);
  });

  it('关闭动作:活动组(无 data-unfocused)的活动 / 未保存 / 悬停 tab 不透明;非活动组的为 0.5;键盘焦点不透明', () => {
    const FOCUSED = '.wm-tab-nav:not([data-unfocused="true"])';
    for (const state of [':hover', '[data-active="true"]', '[data-dirty="true"]']) {
      // 不分组的规则只给 0.5(不再有不分组的「活动 tab 常显」)
      expect(exactBody(`.wm-tab-nav-item${state} .wm-tab-nav-item__close`)).toMatch(/^\s*opacity:\s*0\.5;\s*$/);
      expect(exactBody(`${FOCUSED} .wm-tab-nav-item${state} .wm-tab-nav-item__close`)).toMatch(/opacity:\s*1;/);
    }
    expect(exactBody('.wm-tab-nav-item:focus-visible .wm-tab-nav-item__close')).toMatch(/opacity:\s*1;/);
    // 键盘焦点规则写在 0.5 规则之后(同特异性,后者胜)
    expect(SRC).toContain('.wm-tab-nav-item[data-dirty="true"] .wm-tab-nav-item__close');
    expect(SRC.indexOf('.wm-tab-nav-item:focus-visible .wm-tab-nav-item__close')).toBeGreaterThan(
      SRC.indexOf('.wm-tab-nav-item[data-dirty="true"] .wm-tab-nav-item__close'),
    );
  });

  it('未保存:关闭按钮未悬停时只画 ●、悬停时只画 ✕', () => {
    expect(ruleBody(SRC, '.wm-tab-nav-item__close:not(:hover) > .wm-tab-nav-item__dirty-dot ~ .wm-tab-nav-item__close-icon')).toMatch(
      /display:\s*none/,
    );
    expect(ruleBody(SRC, '.wm-tab-nav-item__close:hover > .wm-tab-nav-item__dirty-dot')).toMatch(/display:\s*none/);
  });
});

describe('TruncateStart 样式契约', () => {
  const SRC = css('src/design/TruncateStart.css');

  it('单行、溢出省略,方向 rtl 使截断与省略号落在开头;文本仍左对齐', () => {
    const body = ruleBody(SRC, '.wm-truncate-start');
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).toMatch(/white-space:\s*nowrap/);
    expect(body).toMatch(/text-overflow:\s*ellipsis/);
    expect(body).toMatch(/direction:\s*rtl/);
    expect(body).toMatch(/text-align:\s*left/);
    expect(body).toMatch(/min-width:\s*0/);
  });

  it('内层按 ltr 隔离:路径开头的 / 等中性标点不被 rtl 挪到末尾', () => {
    const body = ruleBody(SRC, '.wm-truncate-start > [dir="ltr"]');
    expect(body).toMatch(/unicode-bidi:\s*isolate/);
  });

  it('内层末尾生成 LRM:行尾空白不被双向算法 L1 重置成 rtl 挪到行首', () => {
    const body = ruleBody(SRC, '.wm-truncate-start > [dir="ltr"]::after');
    expect(body).toMatch(/content:\s*"\\200E"/);
  });
});

describe('EmptyState 样式契约', () => {
  const SRC = css('src/design/EmptyState.css');

  it('占满可用空间并居中,弱化正文色、无边框', () => {
    const body = ruleBody(SRC, '.wm-empty-state');
    expect(body).toMatch(/flex:\s*1 1 auto/);
    expect(body).toMatch(/align-items:\s*center/);
    expect(body).toMatch(/justify-content:\s*center/);
    expect(body).toMatch(/text-align:\s*center/);
    expect(body).toMatch(/color:\s*var\(--md-on-surface-variant\)/);
    expect(body).not.toMatch(/border/);
  });
});

describe('Tabs 样式契约(与设置页导航同一选中样式)', () => {
  const SRC = css('src/design/Tabs.css');

  it('选中项:左侧 2px primary 竖条 + surface-container-high 底(同设置页 border-accent bg-hover),不再是填充描边药丸', () => {
    const base = ruleBody(SRC, '.wm-tab-button');
    expect(base).toMatch(/border-left:\s*2px solid transparent/);
    expect(base).not.toMatch(/border-radius:\s*var\(--wm-radius-xl\)/);
    const active = ruleBody(SRC, '.wm-tab-button[data-active="true"]');
    expect(active).toMatch(/border-left-color:\s*var\(--md-primary\)/);
    expect(active).toMatch(/background-color:\s*var\(--md-surface-container-high\)/);
    expect(active).not.toMatch(/secondary-container/);
  });
});

// design CSS 必须在 Tailwind 的 components 层里:Tailwind v4 的 utility 在 `@layer utilities`,不在任何 layer 里的
// 样式(unlayered)无论选择器多弱都压过所有 layer —— 调用方传给 design 组件的 className(如 `@max-md:hidden`、
// `w-24`、`overflow-x-auto`)会被组件基类静默覆盖。层顺序 theme < base < components < utilities。
describe('design CSS 层级', () => {
  const TAILWIND = css('src/styles/tailwind.css');
  const INDEX = css('src/design/index.css');
  const designFiles = execFileSync('git', ['ls-files', 'src/design/*.css', 'src/design/*.tsx'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f !== '');

  it('tailwind.css 以 layer(components) 引入 design/index.css,且在 tailwindcss 之后', () => {
    const lines = TAILWIND.split('\n').map((l) => l.trim());
    const tw = lines.findIndex((l) => /^@import\s+["']tailwindcss["']/.test(l));
    const design = lines.findIndex((l) => /^@import\s+["']\.\.\/design\/index\.css["']/.test(l));
    expect(tw).toBeGreaterThanOrEqual(0);
    expect(design).toBeGreaterThan(tw);
    expect(lines[design]).toMatch(/layer\(components\)\s*;$/);
  });

  it('index.css 汇总全部 design 组件 CSS(无遗漏 → 无 unlayered 漏网)', () => {
    const imported = Array.from(INDEX.matchAll(/@import\s+['"]\.\/([\w-]+\.css)['"]/g), (m) => m[1]).sort();
    const all = designFiles
      .filter((f) => f.endsWith('.css') && !f.endsWith('/index.css'))
      .map((f) => f.slice('src/design/'.length))
      .sort();
    expect(imported).toEqual(all);
  });

  // design CSS 进 Tailwind 管线后由 lightningcss 按目标浏览器补前缀:源码同时写 `backdrop-filter` 与
  // `-webkit-backdrop-filter` 时,产物只剩带前缀那条 —— Chromium(Electron)不认,遮罩模糊整个丢失。
  it('design CSS 不手写 -webkit- 前缀属性(前缀交给构建按目标补)', () => {
    const hits = designFiles
      .filter((f) => f.endsWith('.css'))
      .flatMap((f) => (css(f).match(/^\s*-webkit-[a-z-]+\s*:/gm) ?? []).map((m) => `${f}: ${m.trim()}`));
    expect(hits).toEqual([]);
  });

  it('design 组件不在 TS 里直接 import 自身 CSS(否则打出一份 unlayered 副本,仍压过 utilities)', () => {
    const hits = designFiles
      .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
      .filter((f) => /^\s*import\s+['"][^'"]+\.css['"]/m.test(css(f)));
    expect(hits).toEqual([]);
  });
});

// 非 design 的原生 <button> / <a href> / 可 Tab 到的自定义控件(tabindex≥0)/ <summary>(状态栏 / 插件市场等行内文本按钮、
// 链接,注释说明为何不用 design)键盘焦点环与 design 控件同为
// focus-ring 蓝(VSCode focusBorder),不落回系统强调色(Chromium outline: auto)。规则放 base 层:design(components)
// 与调用方 utility(focus-visible:outline-*)仍可覆盖。
describe('原生按钮键盘焦点环', () => {
  const THEME = css('src/styles/theme.css');

  // 选择器包一层 :where() 零特异性:design 组件(components 层)、调用方 utility(FileRow 的 focus-visible:outline-*)、
  // dockview.css(未分层)都能覆盖;不含 contenteditable(CodeMirror / ProseMirror 内容区不画轮廓,编辑器聚焦无边框)。
  const BASE_FOCUS_SELECTOR = ':where(button, a[href], [tabindex]:not([tabindex="-1"]), summary):focus-visible';

  it('theme.css 的 @layer base 给原生按钮 / 链接 / 可 Tab 到的自定义控件 / summary 的 focus-visible 1px focus-ring 实线轮廓', () => {
    const base = THEME.match(/@layer base\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const body = ruleBody(base, BASE_FOCUS_SELECTOR);
    expect(body).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
    expect(base).not.toMatch(/contenteditable/);
  });

  // 原生复选框 / 单选框(设置页布尔项、查找框选项等):键盘焦点同为 focus-ring,不落回系统强调色(Chromium outline: auto)。
  // HC 下 high-contrast.css 的 2px focusBorder 规则(含 input)特异性更高,照常覆盖。
  it('原生复选框 / 单选框的 focus-visible 同为 1px focus-ring 轮廓(:where 零特异性)', () => {
    const base = THEME.match(/@layer base\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const body = ruleBody(base, ':where(input[type="checkbox"], input[type="radio"]):focus-visible');
    expect(body).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
  });

  it('原生按钮不用 outline-none 去掉焦点环而不补 focus-visible 轮廓', () => {
    const files = execFileSync('git', ['ls-files', 'src/*.tsx'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => f !== '' && !f.startsWith('src/design/') && !f.includes('__tests__'));
    const hits = files.flatMap((f) =>
      Array.from(css(f).matchAll(/<button\b[^>]*?className="([^"]*)"/gs), (m) => m[1] ?? '')
        .filter((cls) => /\boutline-none\b/.test(cls) && !/focus-visible:outline/.test(cls))
        .map((cls) => `${f}: ${cls}`),
    );
    expect(hits).toEqual([]);
  });
});

// 全局滚动条默认(scrollbar-width / -color)须在 base 层:未分层规则压过所有 @layer(与特异性
// 无关),调用方 utility(编辑器 tab 栏 [scrollbar-width:none])与 design 组件(ScrollArea)就覆盖不了 —— tab 栏本该隐藏的
// 滚动条变回 thin,悬停时压在 tab 文字上。jsdom 不算层叠,按源码钉;真实计算值由 e2e editor-tabs-scrollbar-hidden 断言。
describe('全局滚动条规则', () => {
  const THEME = css('src/styles/theme.css');
  /** 去掉注释与 @layer 块后剩下的未分层部分。 */
  function unlayered(src: string): string {
    let out = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (;;) {
      const at = out.search(/@layer\s+[\w-]+\s*\{/);
      if (at < 0) return out;
      let depth = 0;
      let i = out.indexOf('{', at);
      for (; i < out.length; i++) {
        if (out[i] === '{') depth++;
        else if (out[i] === '}' && --depth === 0) break;
      }
      out = out.slice(0, at) + out.slice(i + 1);
    }
  }

  it('theme.css 的全局 scrollbar-width / scrollbar-color 规则不在未分层部分', () => {
    const rest = unlayered(THEME);
    // 只看滚动条属性 / 伪元素(--md-scrollbar-slider* 是终端滑块色 token,不是滚动条规则)
    expect(rest).not.toMatch(/scrollbar-(width|color)\s*:|::-webkit-scrollbar/);
    expect(THEME).toMatch(/@layer base\s*\{\s*\*\s*\{\s*scrollbar-width:\s*thin;/);
  });

  it('编辑器 tab 栏用 utility 隐藏滚动条(依赖上面的分层才生效)', () => {
    expect(css('src/panels/Editor/EditorHeader.tsx')).toContain('[scrollbar-width:none]');
  });
});
