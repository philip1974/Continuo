// @vitest-environment jsdom
// BDD:代码编辑器 Tab 缩进 / ⇧Tab 反缩进;Esc 后 Tab 交给浏览器移出焦点(VSCode 同)。见同目录 README 第 1 条。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { basicSetup } from 'codemirror';
import { prepareAnnouncer, resetAnnouncerForTests } from '../../lib/announce';
import { setLocale } from '../../i18n';
import { withCodeBlockBasicSetup } from '../../panels/Editor/codemirror-basic-setup';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { coApp } from '../../plugins/co-app';
import { useKeybindingsStore } from '../../plugins/keybindings/keybindings-store';

const A = '/w/a.ts';
const TEXT = 'line1\nline2\n';

function mount(): EditorView {
  render(<CodeEditor key={A} tabId={A} value={TEXT} fileName={A} onChange={() => {}} />);
  const view = useEditorStore.getState().viewRefs.get(A) as EditorView;
  expect(view).toBeTruthy();
  return view;
}

/** 在编辑区派发一次按键,返回事件是否被编辑器处理(preventDefault)。 */
function press(view: EditorView, init: KeyboardEventInit & { keyCode: number }): boolean {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  // jsdom 的 KeyboardEventInit 不认 keyCode;CodeMirror 按 keyCode 判 Tab / Esc
  Object.defineProperty(event, 'keyCode', { value: init.keyCode });
  view.contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
}

const TAB = { key: 'Tab', code: 'Tab', keyCode: 9 };

beforeEach(() => {
  // jsdom 没有 Range 的布局接口(Tab 缩进的 scrollIntoView 触发的测量会用到)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  clearEditorViewStates();
  useEditorStore.setState({ tabs: [createTab(A, TEXT)], activeTabId: A, viewRefs: new Map() });
});
afterEach(() => cleanup());

describe('代码编辑器 Tab / ⇧Tab', () => {
  it('Tab 缩进当前行并被编辑器处理(焦点不移出)', () => {
    const view = mount();
    view.dispatch({ selection: { anchor: 0 } });
    expect(press(view, TAB)).toBe(true);
    expect(view.state.doc.line(1).text).not.toBe('line1');
    expect(view.state.doc.line(1).text.trim()).toBe('line1');
  });

  it('⇧Tab 反缩进', () => {
    const view = mount();
    view.dispatch({ selection: { anchor: 0 } });
    press(view, TAB);
    expect(press(view, { ...TAB, shiftKey: true })).toBe(true);
    expect(view.state.doc.line(1).text).toBe('line1');
  });

  it('Esc 后紧接着 Tab:编辑器不处理(浏览器默认移出焦点),文档不变', () => {
    const view = mount();
    view.dispatch({ selection: { anchor: 0 } });
    press(view, { key: 'Escape', code: 'Escape', keyCode: 27 });
    expect(press(view, TAB)).toBe(false);
    expect(view.state.doc.toString()).toBe(TEXT);
  });
});

// VSCode editor.action.toggleTabFocusMode:mac ⌃⇧M、其它 ⌃M;本项目另保留 CodeMirror 的 mac ⇧⌥M(按物理键 KeyM 认,
// 真实 ⇧⌥M 的 key 是「Â」)。切换后读屏 alert 播报 VSCode 同义文案。
describe('切换「Tab 移动焦点」(常驻)', () => {
  const ON = 'Pressing Tab will now move focus to the next focusable element';
  const OFF = 'Pressing Tab will now insert the tab character';
  const spoken = () =>
    [...document.querySelectorAll('[data-live-announcer] [aria-live="assertive"] > *')].map((el) => el.textContent ?? '');
  const MAC_SHIFT_ALT_M = { key: 'Â', code: 'KeyM', keyCode: 77, shiftKey: true, altKey: true };
  const MAC_CTRL_SHIFT_M = { key: 'M', code: 'KeyM', keyCode: 77, shiftKey: true, ctrlKey: true };
  const CTRL_M = { key: 'm', code: 'KeyM', keyCode: 77, ctrlKey: true };

  beforeEach(() => {
    setLocale('en');
    prepareAnnouncer(document);
  });
  afterEach(() => {
    resetAnnouncerForTests();
    vi.restoreAllMocks();
  });

  it('播报跟界面语言(zh / ko)', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const view = mount();
    setLocale('zh');
    press(view, CTRL_M);
    setLocale('ko');
    press(view, CTRL_M);
    setLocale('en');
    expect(spoken()).toEqual(['现在按制表键会将焦点移动到下一个可聚焦元素', '이제 탭 키를 누르면 탭 문자가 삽입됩니다']);
  });

  /** 切换键 → Tab 不被处理、文档不变;再按一次 → Tab 恢复缩进。播报开 / 关文案。 */
  function expectToggles(view: EditorView, toggle: KeyboardEventInit & { keyCode: number }): void {
    view.dispatch({ selection: { anchor: 0 } });
    expect(press(view, toggle)).toBe(true);
    expect(press(view, TAB)).toBe(false);
    expect(press(view, TAB)).toBe(false); // 常驻:连按仍移出焦点
    expect(view.state.doc.toString()).toBe(TEXT);
    expect(press(view, toggle)).toBe(true);
    expect(press(view, TAB)).toBe(true);
    expect(view.state.doc.line(1).text.trim()).toBe('line1');
    expect(view.state.doc.line(1).text).not.toBe('line1');
    expect(spoken()).toEqual([ON, OFF]);
  }

  it('mac:⇧⌥M(key 为 Â)切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    expectToggles(mount(), MAC_SHIFT_ALT_M);
  });

  it('mac:⌃⇧M(VSCode 键位)切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    expectToggles(mount(), MAC_CTRL_SHIFT_M);
  });

  it('Windows / Linux:⌃M 切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    expectToggles(mount(), CTRL_M);
  });

  // 字母键按布局字符认(VSCode macLinuxKeyboardMapper 把 KeyCode.KeyM 映射到当前布局打出 m 的键;同全局快捷键 event-hotkey-key)
  it('mac AZERTY:⌃⇧ + 标着 M 的键(code Semicolon)切换;⌃⇧ + 标着「,」的键(code KeyM,key ?)不切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const view = mount();
    view.dispatch({ selection: { anchor: 0 } });
    expect(press(view, { key: '?', code: 'KeyM', keyCode: 188, shiftKey: true, ctrlKey: true })).toBe(false);
    expect(spoken()).toEqual([]);
    expectToggles(view, { key: 'M', code: 'Semicolon', keyCode: 77, shiftKey: true, ctrlKey: true });
  });

  it('Windows AZERTY:Ctrl + 标着 M 的键切换并播报(不经 basicSetup 的 Ctrl-m 静默切换),Ctrl + 标着「,」的键不切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const view = mount();
    view.dispatch({ selection: { anchor: 0 } });
    expect(press(view, { key: ',', code: 'KeyM', keyCode: 188, ctrlKey: true })).toBe(false);
    expect(press(view, TAB)).toBe(true); // 仍缩进:模式未切换
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: TEXT } });
    expect(spoken()).toEqual([]);
    expectToggles(view, { key: 'm', code: 'Semicolon', keyCode: 77, ctrlKey: true });
  });

  it('非拉丁布局(俄文):⌃M 按物理键 KeyM 认', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    expectToggles(mount(), { key: 'ь', code: 'KeyM', keyCode: 77, ctrlKey: true });
  });

  // 用户键位优先于默认的 toggleTabFocusMode(VSCode 用户 keybindings 压过默认):让出给全局分发,不切换、不 preventDefault
  it('用户把 ⌃⇧M 绑给别的命令:编辑器不切换、不拦截按键', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const reg = coApp.commands.register({ id: 'test.user-ctrl-shift-m', title: 'x', fn: () => {} });
    useKeybindingsStore.setState({ overrides: { 'test.user-ctrl-shift-m': 'ctrl+shift+m' } });
    try {
      const view = mount();
      view.dispatch({ selection: { anchor: 0 } });
      // 不看 defaultPrevented:jsdom 里 CodeMirror 按模块加载时的 navigator 判平台(非 mac),Mod-Shift-m(诊断面板)会接住 ⌃⇧M
      press(view, MAC_CTRL_SHIFT_M);
      expect(spoken()).toEqual([]);
      expect(press(view, TAB)).toBe(true);
      // ⇧⌥M 未被改绑:照常切换
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: TEXT } });
      expectToggles(view, MAC_SHIFT_ALT_M);
    } finally {
      useKeybindingsStore.setState({ overrides: {} });
      reg.dispose();
    }
  });

  it('Windows / Linux:用户把 ⌃M 绑给别的命令 → 编辑器不切换、不 preventDefault(交给全局分发)', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const reg = coApp.commands.register({ id: 'test.user-ctrl-m', title: 'x', fn: () => {} });
    useKeybindingsStore.setState({ overrides: { 'test.user-ctrl-m': 'ctrl+m' } });
    try {
      const view = mount();
      view.dispatch({ selection: { anchor: 0 } });
      expect(press(view, CTRL_M)).toBe(false);
      expect(spoken()).toEqual([]);
      expect(press(view, TAB)).toBe(true);
    } finally {
      useKeybindingsStore.setState({ overrides: {} });
      reg.dispose();
    }
  });

  /** 按 Crepe 代码块的实际扩展构造(@milkdown/crepe feature/code-mirror:keymap.of(defaultKeymap.concat(indentWithTab)) + basicSetup)。 */
  function withCodeBlock(run: (view: EditorView) => void): void {
    const parent = document.body.appendChild(document.createElement('div'));
    const crepeExtensions = [keymap.of(defaultKeymap.concat(indentWithTab)), basicSetup];
    const view = new EditorView({ parent, state: EditorState.create({ doc: TEXT, extensions: withCodeBlockBasicSetup(crepeExtensions) }) });
    try {
      run(view);
    } finally {
      view.destroy();
      parent.remove();
    }
  }

  it('Markdown 代码块(Crepe 自带 basicSetup):mac ⇧⌥M 切换', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    withCodeBlock((view) => expectToggles(view, MAC_SHIFT_ALT_M));
  });

  it('Markdown 代码块:Windows / Linux ⌃M、AZERTY Ctrl + 标着 M 的键切换并播报(Crepe 键表的 Ctrl-m 不另行静默切换)', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    withCodeBlock((view) => expectToggles(view, CTRL_M));
    resetAnnouncerForTests();
    prepareAnnouncer(document);
    withCodeBlock((view) => expectToggles(view, { key: 'm', code: 'Semicolon', keyCode: 77, ctrlKey: true }));
  });

  it('Markdown 代码块:Windows / Linux 用户把 ⌃M 绑给别的命令 → 不切换、不 preventDefault(Crepe 键表的 Ctrl-m 也不切换)', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const reg = coApp.commands.register({ id: 'test.user-ctrl-m-code-block', title: 'x', fn: () => {} });
    useKeybindingsStore.setState({ overrides: { 'test.user-ctrl-m-code-block': 'ctrl+m' } });
    try {
      withCodeBlock((view) => {
        view.dispatch({ selection: { anchor: 0 } });
        expect(press(view, CTRL_M)).toBe(false);
        expect(spoken()).toEqual([]);
        expect(press(view, TAB)).toBe(true);
      });
    } finally {
      useKeybindingsStore.setState({ overrides: {} });
      reg.dispose();
    }
  });
});
