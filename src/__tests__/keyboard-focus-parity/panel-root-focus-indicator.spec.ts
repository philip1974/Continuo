// @vitest-environment jsdom
// BDD:只经脚本聚焦的面板根落点(空编辑器组、输出面板、主窗空态、欢迎页、资源管理器空态)键盘获焦时有可见焦点指示:
// focus-visible 且获焦时最近一次输入是键盘 → 内描边 1px --md-focus-ring(VSCode focusBorder;四套主题各有值);鼠标操作带来的焦点
//(如点 ✕ 关最后一个 tab,焦点原在编辑器时 Chromium 也算 focus-visible)不显示。见同目录 README 第 9 条。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KEYBOARD_FOCUS_ATTR, trackKeyboardFocusModality } from '@/shell/keyboard-focus-modality';

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const RING = [
  'keyboard-focus:outline-solid',
  'keyboard-focus:outline-1',
  'keyboard-focus:-outline-offset-1',
  'keyboard-focus:outline-focus-ring',
];

/** 文件里带 marker 的那个 JSX 元素的 className。 */
function classNameNear(file: string, marker: string, nth = 0): string {
  const s = src(file);
  let at = -1;
  for (let i = 0; i <= nth; i += 1) at = s.indexOf(marker, at + 1);
  expect(at, `${file}: ${marker}`).toBeGreaterThanOrEqual(0);
  const m = /className="([^"]*)"/.exec(s.slice(at, at + 1200));
  return m![1]!;
}

describe('面板根落点的焦点指示', () => {
  it.each([
    ['src/panels/Editor/EditorPanel.tsx', 'data-editor-panel-root=""', 0],
    ['src/panels/Output.tsx', 'data-panel-focus-root=""', 0],
    ['src/panels/Output.tsx', 'data-panel-focus-root=""', 1],
    ['src/shell/dock/EmptyState.tsx', 'data-dock-empty=""', 0],
    ['src/panels/Welcome/WelcomePage.tsx', 'data-welcome-page=""', 0],
    ['src/panels/Explorer/FolderTree.tsx', 'ref={emptyStateRef}', 0],
  ] as const)('%s(%s #%i)', (file, marker, nth) => {
    const cls = classNameNear(file, marker, nth).split(/\s+/);
    for (const c of RING) expect(cls, c).toContain(c);
    // 不再用裸 focus-visible 描边(鼠标操作带来的焦点也会画)
    expect(cls.some((c) => c.startsWith('focus-visible:outline'))).toBe(false);
  });

  it('keyboard-focus 变体 = :focus-visible 且 <html data-keyboard-focus>;DockShell 安装跟踪', () => {
    expect(src('src/styles/tailwind.css')).toContain(
      '@custom-variant keyboard-focus (:root[data-keyboard-focus] &:focus-visible);',
    );
    expect(src('src/shell/dock/DockShell.tsx')).toContain('trackKeyboardFocusModality(),');
  });

  it('--md-focus-ring 在四套主题(light / dark / hc-dark / hc-light)都有值', () => {
    const tokens = src('src/styles/design-tokens.css');
    expect(tokens.match(/--md-focus-ring:\s*#[0-9a-f]{6}/gi)?.length).toBe(4);
    expect(src('src/styles/theme.css')).toContain('--color-focus-ring: var(--md-focus-ring)');
  });
});

describe('获焦方式跟踪', () => {
  let tracker: { dispose: () => void } | null = null;
  afterEach(() => {
    tracker?.dispose();
    tracker = null;
    document.body.innerHTML = '';
  });
  const marked = () => document.documentElement.hasAttribute(KEYBOARD_FOCUS_ATTR);

  it('获焦时最近一次输入是键盘 → 标记;是指针(pointerdown / mousedown)→ 不标;获焦后的按键不改标记', () => {
    tracker = trackKeyboardFocusModality();
    document.body.innerHTML = '<textarea data-x="editor"></textarea><div tabindex="-1" data-x="root"></div>';
    const editor = document.querySelector<HTMLElement>('[data-x="editor"]')!;
    const root = document.querySelector<HTMLElement>('[data-x="root"]')!;
    // ⌘W 关最后一个 tab → 焦点给空组根:键盘
    editor.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', metaKey: true }));
    root.focus();
    expect(marked()).toBe(true);
    // 鼠标点 ✕ 关 tab → 焦点给空组根:不标
    editor.focus();
    document.dispatchEvent(new Event('pointerdown'));
    root.focus();
    expect(marked()).toBe(false);
    // 之后按键(焦点不动)不让描边冒出来
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(marked()).toBe(false);
    // mousedown 同 pointerdown
    editor.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6' }));
    document.dispatchEvent(new Event('mousedown'));
    root.focus();
    expect(marked()).toBe(false);
  });

  it('dispose 后摘掉标记、不再跟踪', () => {
    tracker = trackKeyboardFocusModality();
    document.body.innerHTML = '<div tabindex="-1" data-x="root"></div>';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6' }));
    document.querySelector<HTMLElement>('[data-x="root"]')!.focus();
    expect(marked()).toBe(true);
    tracker.dispose();
    tracker = null;
    expect(marked()).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6' }));
    (document.activeElement as HTMLElement).blur();
    document.querySelector<HTMLElement>('[data-x="root"]')!.focus();
    expect(marked()).toBe(false);
  });
});
