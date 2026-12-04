// @vitest-environment jsdom
// BDD: editor-language-commands —— 诊断面板(⇧⌘M,CodeMirror lint 面板)的焦点与外观。见同目录 README「诊断面板」。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTheme } from '@/panels/Editor/code-editor-theme';

const views: EditorView[] = [];

function mount(): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc: 'const a = 1;\n', extensions: [codeEditorBasicSetup, codeEditorTheme('dark')] }),
    parent,
  });
  views.push(view);
  return view;
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});

afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

/** ⇧⌘M / Ctrl+Shift+M(jsdom 非 mac:Mod = Ctrl)。 */
function pressToggle(target: EventTarget): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: 'M',
    code: 'KeyM',
    keyCode: 77,
    ctrlKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(e);
  return e;
}

const panelOf = (v: EditorView) => v.dom.querySelector<HTMLElement>('.cm-panel-lint');

/** 在编辑器里按 ⇧⌘M 打开诊断面板(CodeMirror openLintPanel:列表获焦)。 */
function openPanel(v: EditorView): HTMLElement {
  v.focus();
  pressToggle(v.contentDOM);
  const panel = panelOf(v);
  if (!panel) throw new Error('lint panel not open');
  return panel;
}

describe('诊断面板:关闭后焦点回到编辑器', () => {
  it('⇧⌘M 打开 → 诊断列表获焦', () => {
    const v = mount();
    const panel = openPanel(v);
    expect(document.activeElement).toBe(panel.querySelector('ul'));
  });

  it('点「×」(键盘 Space / Enter 或鼠标)关闭 → 焦点回到编辑器正文,不丢到 body', () => {
    const v = mount();
    const panel = openPanel(v);
    const close = panel.querySelector<HTMLButtonElement>('button[name=close]')!;
    close.focus();
    close.click();
    expect(panelOf(v)).toBeNull();
    expect(document.activeElement).toBe(v.contentDOM);
  });

  it('列表获焦时再按 ⇧⌘M → 关闭面板并聚焦编辑器(VSCode 问题面板获焦时 ⇧⌘M 关闭)', () => {
    const v = mount();
    const panel = openPanel(v);
    const e = pressToggle(panel.querySelector('ul')!);
    expect(e.defaultPrevented).toBe(true);
    expect(panelOf(v)).toBeNull();
    expect(document.activeElement).toBe(v.contentDOM);
  });

  it('面板开着、焦点在编辑器 → ⇧⌘M 聚焦列表(不关闭;VSCode 问题面板可见未获焦时聚焦它)', () => {
    const v = mount();
    openPanel(v);
    v.focus();
    pressToggle(v.contentDOM);
    expect(panelOf(v)).not.toBeNull();
    expect(document.activeElement).toBe(panelOf(v)!.querySelector('ul'));
  });

  it('Esc 关闭仍聚焦编辑器(CodeMirror 原有)', () => {
    const v = mount();
    const panel = openPanel(v);
    panel.querySelector('ul')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
    expect(panelOf(v)).toBeNull();
    expect(document.activeElement).toBe(v.contentDOM);
  });
});

/** 编辑器主题(编辑器根上的 ͼ 类)里选择器恰为 `.<主题类><rest>` 的规则的声明。 */
function themeRuleBodies(view: EditorView, rest: string): string[] {
  const classes = [...view.dom.classList].filter((c) => c.startsWith('ͼ'));
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const adopted = (document.adoptedStyleSheets ?? []).flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText)).join('\n');
  const out: string[] = [];
  for (const m of `${css}\n${adopted}`.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (selectors.some((s) => classes.some((c) => s === `.${c}${rest}`))) out.push(m[2]!);
  }
  return out;
}

describe('诊断面板外观', () => {
  it('诊断列表获焦画焦点环(--md-focus-ring,内嵌;程序化聚焦也显示,故用 :focus)', () => {
    const v = mount();
    const bodies = themeRuleBodies(v, ' .cm-panel.cm-panel-lint ul:focus').join(';');
    expect(bodies).toMatch(/outline:\s*1px solid var\(--md-focus-ring\)/);
    expect(bodies).toMatch(/outline-offset:\s*-1px/);
  });

  it('「No diagnostics」等 info 行竖条用语义 token(--md-info),不用 CodeMirror 写死的 #999', () => {
    const v = mount();
    const bodies = themeRuleBodies(v, ' .cm-diagnostic-info').join(';');
    expect(bodies).toMatch(/border-left-color:\s*var\(--md-info\)/);
  });
});
