// @vitest-environment jsdom
// BDD: editor-color-decorators —— CSS 颜色色块与取色器(VSCode editor.colorDecorators 默认开)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree } from '@codemirror/language';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { languages } from '@codemirror/language-data';
import { redo, undo } from '@codemirror/commands';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useIndentationStore } from '../../panels/Editor/editor-indentation';
import { EDITOR_COLOR_DECORATORS } from '../../plugins/settings/core-setting-specs';
import { colorDecorators, findColors } from '../../panels/Editor/codemirror-color-decorators';
import { colorFromFunction, colorFromHex, colorFromName, formatColorLike, pickedColor } from '../../panels/Editor/css-color';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { coApp } from '../../plugins/co-app';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

function found(doc: string, lang: Extension): string[] {
  const state = EditorState.create({ doc, extensions: [lang] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return findColors(state, 0, doc.length).map((m) => doc.slice(m.from, m.to));
}

describe('识别哪些颜色(VSCode css-languageservice findDocumentColors)', () => {
  it('hex 3 / 4 / 6 / 8 位、rgb / rgba、hsl / hsla、hwb(逗号或空格 + / alpha 写法)、命名色', () => {
    const doc =
      'a { b: #f00; c: #f008; d: #ff0000; e: #ff000080; f: rgb(0, 128, 255); g: rgba(0,0,0,.5); ' +
      'h: hsl(120 50% 50% / 50%); i: hsla(120, 50%, 50%, 1); j: hwb(90deg 10% 20%); k: RebeccaPurple; }';
    expect(found(doc, css())).toEqual([
      '#f00', '#f008', '#ff0000', '#ff000080', 'rgb(0, 128, 255)', 'rgba(0,0,0,.5)',
      'hsl(120 50% 50% / 50%)', 'hsla(120, 50%, 50%, 1)', 'hwb(90deg 10% 20%)', 'RebeccaPurple',
    ]);
  });

  it('不是颜色的不标:非法 hex 长度、越界分量、参数个数不对、注释 / 字符串 / 选择器 / 属性名、transparent / currentColor', () => {
    const doc =
      '/* red #fff */ .red #main { color: #12345; a: rgb(300, 0, 0); b: rgb(1, 2); c: "red"; ' +
      'd: transparent; e: currentColor; red: 1px; f: var(--x, blue); }';
    expect(found(doc, css())).toEqual(['blue']);
  });

  it('SCSS / LESS(变量值、嵌套规则)与 HTML 的 <style>、style 属性;JS 里的同名文字不标', async () => {
    const load = (name: string) => languages.find((l) => l.name === name)!.load();
    expect(found('$c: #fff;\n.a { &:hover { color: red; } b: darken($c, 10%); }', await load('SCSS'))).toEqual(['#fff', 'red']);
    expect(found('@c: #fff;\n.a { color: rgba(1, 2, 3, .5); }', await load('LESS'))).toEqual(['#fff', 'rgba(1, 2, 3, .5)']);
    expect(found('<style>.a { color: red }</style><p class="red" style="color: #0f0">x</p>', html())).toEqual(['red', '#0f0']);
    expect(found('const red = rgb(1, 2, 3); f("#fff")', javascript())).toEqual([]);
  });
});

describe('解析与按原格式写回(VSCode getColorPresentations + guessColorPresentation)', () => {
  const rewrite = (text: string, r: number, g: number, b: number): string => {
    const original = text.startsWith('#')
      ? colorFromHex(text)!
      : (colorFromName(text) ?? colorFromFunction(text.slice(0, text.indexOf('(')), text.slice(text.indexOf('('))))!;
    return formatColorLike(text, original, pickedColor(r, g, b, original.alpha));
  };

  it('各格式解析出正确分量', () => {
    expect(colorFromHex('#f008')).toEqual({ red: 1, green: 0, blue: 0, alpha: 0x88 / 255 });
    expect(colorFromFunction('rgb', '(0 51 255 / 50%)')).toEqual({ red: 0, green: 0.2, blue: 1, alpha: 0.5 });
    expect(colorFromFunction('hsl', '(0, 100%, 50%)')).toEqual({ red: 1, green: 0, blue: 0, alpha: 1 });
    expect(colorFromFunction('hwb', '(0.5turn 0% 0%)')).toEqual({ red: 0, green: 1, blue: 1, alpha: 1 });
    expect(colorFromName('RED')).toEqual({ red: 1, green: 0, blue: 0, alpha: 1 });
  });

  it('写回保持原写法:hex 仍 hex、rgb 仍 rgb、hsl 仍 hsl、hwb 仍 hwb;alpha 保留', () => {
    expect(rewrite('#FF0000', 0, 128, 255)).toBe('#0080ff');
    expect(rewrite('#ff000080', 0, 128, 255)).toBe('#0080ff80');
    expect(rewrite('rgb(255, 0, 0)', 0, 128, 255)).toBe('rgb(0, 128, 255)');
    expect(rewrite('rgba(255,0,0,.5)', 0, 128, 255)).toBe('rgba(0, 128, 255, 0.5)');
    expect(rewrite('hsl(0, 100%, 50%)', 0, 255, 0)).toBe('hsl(120, 100%, 50%)');
    expect(rewrite('hwb(0 0% 0%)', 0, 255, 0)).toBe('hwb(120 0% 0%)');
  });

  it('命名色写回 rgb(VSCode 取第一种写法);3 位 hex 与 alpha 为 1 的 hsla 仍写同族(刻意差异)', () => {
    expect(rewrite('red', 0, 128, 255)).toBe('rgb(0, 128, 255)');
    expect(rewrite('#f00', 0, 128, 255)).toBe('#0080ff');
    expect(rewrite('hsla(0, 100%, 50%, 1)', 0, 255, 0)).toBe('hsl(120, 100%, 50%)');
  });
});

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

/**
 * 把视图的语法树解析到文末并让插件看到(空事务带出新树):色块按语法树找颜色,CodeMirror 首次 / 编辑后的解析有时间预算
 *(约 20ms),高负载下预算内解析不完,剩下的交给空闲回调 —— 同步断言色块前先等解析完,不赌预算。
 */
function parsed(view: EditorView): EditorView {
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  act(() => view.dispatch({}));
  return view;
}

function open(p: string, content: string): EditorView {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} />);
  return parsed(useEditorStore.getState().viewRefs.get(p) as EditorView);
}

const swatches = (view: EditorView) => [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-color-swatch')];
const pickerInput = (view: EditorView) => view.dom.querySelector<HTMLInputElement>('input.cm-color-picker-input');

function pick(input: HTMLInputElement, value: string, event: 'input' | 'change'): void {
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event(event, { bubbles: true }));
  });
}

describe('代码编辑器里的色块与取色器', () => {
  it('默认开:每个颜色值前一个色块(背景 = 该颜色,含 alpha);色块不占文档位置、紧贴颜色开头', () => {
    const doc = '.a {\n  color: #ff0000;\n  background: rgba(0, 0, 255, 0.5);\n}\n';
    const view = open('/w/a.css', doc);
    const s = swatches(view);
    // (alpha 为 1 的 rgba 由 DOM 规整成 rgb)
    expect(s.map((el) => el.style.backgroundColor)).toEqual(['rgb(255, 0, 0)', 'rgba(0, 0, 255, 0.5)']);
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.posAtDOM(s[0]!)).toBe(doc.indexOf('#ff0000'));
    expect(s[0]!.getAttribute('aria-hidden')).toBe('true');
  });

  it('点色块不移动光标 / 不改选区;改色即时写回原格式,取色结束后撤销一次还原', () => {
    const doc = '.a { color: rgb(255, 0, 0); }';
    const view = open('/w/a.css', doc);
    act(() => view.dispatch({ selection: EditorSelection.cursor(2) }));
    const showPicker = vi.fn();
    HTMLInputElement.prototype.showPicker = showPicker;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    act(() => swatches(view)[0]!.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(view.state.selection.main.head).toBe(2);
    const input = pickerInput(view)!;
    expect(input.type).toBe('color');
    expect(input.value).toBe('#ff0000');

    pick(input, '#00ff00', 'input');
    pick(input, '#0080ff', 'input');
    expect(view.state.doc.toString()).toBe('.a { color: rgb(0, 128, 255); }');
    pick(input, '#0080ff', 'change');
    expect(pickerInput(view)).toBeNull();
    expect(view.state.doc.toString()).toBe('.a { color: rgb(0, 128, 255); }');

    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe(doc);
    // 拖动中的中间值不进撤销历史:再撤销没有东西可撤
    let more = true;
    act(() => {
      more = undo(view);
    });
    expect(more).toBe(false);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('焦点在编辑器外(如资源管理器)时点色块 → 编辑器获焦(随后 ⌘Z 撤销的是这次取色),光标不动', () => {
    const doc = '.a { color: #ff0000; }';
    const view = open('/w/a.css', doc);
    act(() => view.dispatch({ selection: EditorSelection.cursor(2) }));
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(view.hasFocus).toBe(false);
    HTMLInputElement.prototype.showPicker = vi.fn();
    act(() => swatches(view)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
    expect(view.hasFocus).toBe(true);
    expect(view.state.selection.main.head).toBe(2);
    pick(pickerInput(view)!, '#00ff00', 'change');
    expect(view.state.doc.toString()).toBe('.a { color: #00ff00; }');
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe(doc);
    outside.remove();
  });

  it('取色面板开着时撤销:撤掉的是这次取色(不是之前的编辑),重做回到取色结果;之前的编辑照常可撤销 / 重做', () => {
    const doc = '.a { color: #ff0000; }\n';
    const view = open('/w/a.css', doc);
    HTMLInputElement.prototype.showPicker = vi.fn();
    // 取色前的编辑(审计场景:第二行打 `.b{}`)
    act(() => view.dispatch({ changes: { from: doc.length, insert: '.b{}' }, userEvent: 'input.type' }));
    parsed(view);
    act(() => swatches(view)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
    const input = pickerInput(view)!;
    pick(input, '#00ff00', 'input');
    pick(input, '#0000ff', 'input');
    expect(view.state.doc.toString()).toBe('.a { color: #0000ff; }\n.b{}');
    const run = (cmd: typeof undo): void =>
      act(() => {
        cmd(view);
      });
    run(undo);
    expect(view.state.doc.toString()).toBe('.a { color: #ff0000; }\n.b{}');
    // 撤销结束了取色:面板之后的改动不再写回
    expect(pickerInput(view)).toBeNull();
    pick(input, '#ffffff', 'input');
    expect(view.state.doc.toString()).toBe('.a { color: #ff0000; }\n.b{}');
    run(redo);
    expect(view.state.doc.toString()).toBe('.a { color: #0000ff; }\n.b{}');
    run(undo);
    run(undo);
    expect(view.state.doc.toString()).toBe(doc);
    run(redo);
    expect(view.state.doc.toString()).toBe('.a { color: #ff0000; }\n.b{}');
    run(redo);
    expect(view.state.doc.toString()).toBe('.a { color: #0000ff; }\n.b{}');
  });

  it('取色中在编辑器里打字:取色结束,取色与打字各是一次编辑,按先后撤销', () => {
    const doc = '.a { color: #ff0000; }';
    const view = open('/w/a.css', doc);
    HTMLInputElement.prototype.showPicker = vi.fn();
    act(() => swatches(view)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
    const input = pickerInput(view)!;
    pick(input, '#00ff00', 'input');
    // 紧接着打字(在合并时间窗内、位置相邻)也不并进取色那一步
    act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' }));
    expect(pickerInput(view)).toBeNull();
    pick(input, '#0000ff', 'input');
    expect(view.state.doc.toString()).toBe('x.a { color: #00ff00; }');
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('.a { color: #00ff00; }');
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('取色前刚打的字不并进取色那一步;取色结束后紧接着打的字也不并进', () => {
    const doc = '.a { color: #ff0000; }';
    const view = open('/w/a.css', doc);
    HTMLInputElement.prototype.showPicker = vi.fn();
    act(() => view.dispatch({ changes: { from: 11, insert: ' ' }, userEvent: 'input.type' }));
    parsed(view);
    act(() => swatches(view)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
    const input = pickerInput(view)!;
    pick(input, '#00ff00', 'input');
    pick(input, '#00ff00', 'change');
    act(() => view.dispatch({ changes: { from: view.state.doc.toString().indexOf(';'), insert: 'a' }, userEvent: 'input.type' }));
    expect(view.state.doc.toString()).toBe('.a { color:  #00ff00a; }');
    const step = (): string => {
      act(() => {
        undo(view);
      });
      return view.state.doc.toString();
    };
    expect([step(), step(), step()]).toEqual(['.a { color:  #00ff00; }', '.a { color:  #ff0000; }', doc]);
  });

  // 第二百六十轮 B 组:冲突比较左侧(磁盘版本,只读)点色块取色改写了文本。VSCode 只读编辑器照样显示色块、可打开取色器,
  // 写回走 executeEdits —— 只读时不改模型(返回 false)
  it('只读视图:照样显示色块、可打开取色器,但改色不写回文本', () => {
    const doc = '.a { color: #ff0000; }';
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [css(), colorDecorators({ enabled: () => true }), EditorState.readOnly.of(true)],
      }),
      parent: document.body,
    });
    try {
      parsed(view);
      const showPicker = vi.fn();
      HTMLInputElement.prototype.showPicker = showPicker;
      expect(swatches(view)).toHaveLength(1);
      act(() => swatches(view)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
      expect(showPicker).toHaveBeenCalledTimes(1);
      const input = pickerInput(view)!;
      pick(input, '#00ff00', 'input');
      pick(input, '#00ff00', 'change');
      expect(view.state.doc.toString()).toBe(doc);
    } finally {
      view.destroy();
      view.dom.remove();
    }
  });

  it('色块与颜色值第一个字符包在不可断开的 span 里(自动换行时不拆到两行);点击、位置不变', () => {
    const doc = '.a { color: #ff0000; }';
    const view = open('/w/a.css', doc);
    const swatch = swatches(view)[0]!;
    const wrap = swatch.parentElement!;
    expect(wrap.classList.contains('cm-color-value')).toBe(true);
    // 色块在颜色值第一个字符之前(CodeMirror 可能在 widget 旁放光标定位用的 img.cm-widgetBuffer)
    expect(swatch.nextSibling?.textContent).toBe('#');
    expect(wrap.textContent).toBe('#');
    expect(getComputedStyle(wrap).whiteSpace).toBe('pre');
    expect(view.posAtDOM(swatch)).toBe(doc.indexOf('#'));
  });

  it('关掉设置 → 色块即时去掉(同一个视图);再开恢复', () => {
    const view = open('/w/a.css', '.a { color: red; }');
    expect(swatches(view)).toHaveLength(1);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_COLOR_DECORATORS.id, false));
    expect(useEditorStore.getState().viewRefs.get('/w/a.css')).toBe(view);
    expect(swatches(view)).toHaveLength(0);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_COLOR_DECORATORS.id, true));
    expect(swatches(view)).toHaveLength(1);
  });

  it('设置 editor.colorDecorators:编辑器 → 外观,布尔,默认开;三语', () => {
    expect(EDITOR_COLOR_DECORATORS).toMatchObject({ id: 'editor.colorDecorators', category: 'editor', type: 'boolean', default: true });
    bootCorePlugins();
    try {
      expect(coApp.settingItems.get(EDITOR_COLOR_DECORATORS.id)).toBeDefined();
    } finally {
      shutdownCorePlugins();
    }
    const k = 'settings.editor.color_decorators.desc' as const;
    expect([en[k], zh[k], ko[k]]).toEqual([
      'Controls whether the editor should render the inline color decorators and color picker.',
      '控制编辑器是否显示内联颜色修饰器和颜色选取器。',
      '편집기에서 인라인 색 데코레이터 및 색 선택을 렌더링할지 여부를 제어합니다.',
    ]);
  });
});
