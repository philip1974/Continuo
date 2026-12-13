// BDD:矮窗口下对话框不越出窗口(VSCode Quick Input 列表随窗口高度收缩,输入框始终可见)。jsdom 不做布局,
// 按源码钉规则;实测见 tests/e2e(600×400 下 Quick Open / 命令面板输入框在窗口内)。见同目录 README「视口」。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

function ruleBody(src: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[}\\s,])${esc}\\s*\\{([^}]*)\\}`, 'gm');
  return Array.from(src.matchAll(re), (m) => m[1] ?? '').join('\n');
}

describe('Modal 视口约束', () => {
  it('.wm-modal-content 高度不超过视口(上下各留 1rem),超出时内容区自身滚动', () => {
    const body = ruleBody(read('src/design/Modal.css'), '.wm-modal-content');
    expect(body).toMatch(/max-height:\s*calc\(100vh - 2rem\)/);
    expect(body).toMatch(/overflow-y:\s*auto/);
  });

  it.each([
    ['Quick Open', 420, 'src/plugins/quick-open/QuickOpenModal.tsx'],
    ['命令面板', 360, 'src/plugins/command-palette/CommandPalette.tsx'],
  ])('%s 结果列表最高 %ipx,且随视口收缩(输入框不被顶出窗口)', (_name, cap, file) => {
    const src = read(file);
    expect(src).toContain(`ref={scrollRef} className="max-h-[min(${cap}px,calc(100vh-8rem))] overflow-y-auto`);
  });
});

// VSCode quickInputController.layout:quick input 固定在 titleBarOffset(无命令中心时 = 标题栏高度,layout.ts quickPickTop)处,
// 不随结果数上下移动;普通对话框仍居中。
describe('Modal placement="top"(quick-pick 类选择器)', () => {
  const css = read('src/design/Modal.css');

  it('顶部对齐、顶边距 = --wm-modal-top-offset(标题栏底边,缺省 0),高度扣掉该偏移', () => {
    const overlay = ruleBody(css, '.wm-modal-overlay[data-placement="top"]');
    expect(overlay).toMatch(/align-items:\s*flex-start/);
    expect(overlay).toMatch(/padding-top:\s*var\(--wm-modal-top-offset,\s*0px\)/);
    const content = ruleBody(css, '.wm-modal-overlay[data-placement="top"] > .wm-modal-content');
    expect(content).toMatch(/max-height:\s*calc\(100vh - var\(--wm-modal-top-offset,\s*0px\) - 1rem\)/);
  });

  it.each([
    'src/plugins/quick-open/QuickOpenModal.tsx',
    'src/plugins/command-palette/CommandPalette.tsx',
    'src/plugins/open-recent/OpenRecentModal.tsx',
    'src/plugins/theme-picker/ThemePickerModal.tsx',
    'src/plugins/locale-picker/LocalePickerModal.tsx',
    'src/plugins/editor-encoding/EncodingPickerModal.tsx',
    'src/plugins/switch-window/SwitchWindowModal.tsx',
    'src/plugins/definition-picker/DefinitionPickerModal.tsx',
  ])('%s 用 placement="top"', (file) => {
    expect(read(file)).toMatch(/<Modal\b[^>]*placement="top"/);
  });

  it.each([
    'src/lib/ConfirmDialog.tsx',
    'src/shell/AgentAuthPrompt.tsx',
    'src/plugins/keybindings/KeybindingCaptureModal.tsx',
    'src/shell/workspace-trust/WorkspaceTrust.tsx',
  ])('普通对话框 %s 仍居中', (file) => {
    expect(read(file)).not.toContain('placement="top"');
  });

  it('主窗标题栏把自身底边写进 --wm-modal-top-offset', () => {
    expect(read('src/shell/TitleBar.tsx')).toContain("'--wm-modal-top-offset'");
  });
});

describe('主窗最小尺寸', () => {
  it('主窗 BrowserWindow 设 minWidth 400 / minHeight 270(同 VSCode 主窗最小尺寸)', () => {
    const src = read('electron/main/index.ts');
    const opts = src.slice(src.indexOf('export function createMainWindow'));
    const ctor = opts.slice(0, opts.indexOf('});'));
    expect(ctor).toMatch(/minWidth:\s*400\b/);
    expect(ctor).toMatch(/minHeight:\s*270\b/);
  });
});
