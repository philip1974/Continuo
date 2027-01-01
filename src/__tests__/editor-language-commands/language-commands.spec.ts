// @vitest-environment jsdom
// BDD: editor-language-commands —— 格式化 / 重命名 / 转到定义 / 快速修复 / 下一个问题 / 触发建议 / 扩展·收缩选区。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView, keymap } from '@codemirror/view';
import { EditorSelection, EditorState, Text, type ChangeSet, type Extension } from '@codemirror/state';
import { NodeSet, NodeType, Tree } from '@lezer/common';
import { styleTags, tags } from '@lezer/highlight';
import { indentUnit, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { yaml } from '@codemirror/lang-yaml';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { cpuMsAsync } from '../_helpers/cpu-time';
import { selectParentSyntax, selectSyntaxLeft, selectSyntaxRight, undo } from '@codemirror/commands';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';
import { nextDiagnosticCommand, startCompletionCommand } from '@/panels/Editor/codemirror-language-commands';
import { editorTextCommandSpecs } from '@/panels/Editor/editor-text-commands';
import { isNonCodeNode, isStringLikeNode } from '@/panels/Editor/codemirror-non-code';
import { notify } from '@/notifications/notify';
import { t } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const views: { tabId: string; view: EditorView }[] = [];

function mount(tabId: string, doc: string, lang: Extension[] = [], anchor = 0, head = anchor): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), ...lang],
    }),
    parent,
  });
  // 语法树解析完再测(首次解析只有约 20ms 预算,高负载下没解析完:折叠 / 匹配括号 / 按语法选择偶发不生效)
  forceParsing(view, view.state.doc.length, 5000);
  // 新 tab 成为活动 tab:上一个视图(命令执行后获焦)让出焦点(真实应用里切 tab 时旧编辑器随之隐藏;获焦的视图优先接命令)
  (document.activeElement as HTMLElement | null)?.blur();
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId: 'editor' });
  useEditorStore.getState().registerView(tabId, view, 'editor');
  views.push({ tabId, view });
  return view;
}

const run = (id: string): Promise<void> => coApp.commands.execute(id);
const text = (v: EditorView): string => v.state.doc.toString();

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useKeybindingsStore.setState({ overrides: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  info = vi.spyOn(notify, 'info').mockImplementation(() => {});
  warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  document.body.innerHTML = '';
});

/** 在代码编辑器正文里按下的键。 */
function keyIn(view: EditorView, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  view.contentDOM.dispatchEvent(e);
  return e;
}

describe('键位(对齐 VSCode,含附加默认键)', () => {
  it('附加默认键:触发建议 mac ⌥Esc / ⌘I、Windows Ctrl+I;扩展 / 收缩选区 mac ⌃⇧→ / ⌃⇧←', () => {
    const mac = editorTextCommandSpecs('mac');
    const other = editorTextCommandSpecs('other');
    const of = (specs: typeof mac, id: string) => specs.find((s) => s.id === id)?.secondaryHotkeys;
    expect(of(mac, 'editor.action.triggerSuggest')).toEqual(['alt+escape', 'mod+i']);
    expect(of(other, 'editor.action.triggerSuggest')).toEqual(['mod+i']);
    expect(of(mac, 'editor.action.smartSelect.expand')).toEqual(['ctrl+shift+right']);
    expect(of(mac, 'editor.action.smartSelect.shrink')).toEqual(['ctrl+shift+left']);
    expect(of(other, 'editor.action.smartSelect.expand')).toBeUndefined();
  });

  it('编辑器正文里按键胜出:⌘I → 触发建议(不再是扩展到父语法节点),⇧⌥F / F2 / F12 / ⌘. / F8,⌃⇧⌘→ / ⌃⇧→', () => {
    const v = mount('/w/a.ts', 'x');
    // 按平台取命令表(注册表里是 jsdom 平台 other 的默认键)
    const win = (init: KeyboardEventInit, platform: 'mac' | 'other' = 'mac') =>
      winningCommandFor(keyIn(v, init), editorTextCommandSpecs(platform), platform, {})?.id;
    expect(win({ key: 'i', code: 'KeyI', metaKey: true })).toBe('editor.action.triggerSuggest');
    expect(win({ key: 'i', code: 'KeyI', ctrlKey: true }, 'other')).toBe('editor.action.triggerSuggest');
    expect(win({ key: 'Ï', code: 'KeyF', altKey: true, shiftKey: true })).toBe('editor.action.formatDocument');
    expect(win({ key: 'F2', code: 'F2' })).toBe('editor.action.rename');
    expect(win({ key: 'F12', code: 'F12' })).toBe('editor.action.revealDefinition');
    expect(win({ key: '.', code: 'Period', metaKey: true })).toBe('editor.action.quickFix');
    expect(win({ key: 'F8', code: 'F8' })).toBe('editor.action.marker.nextInFiles');
    expect(win({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true, shiftKey: true, metaKey: true })).toBe(
      'editor.action.smartSelect.expand',
    );
    expect(win({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true, shiftKey: true })).toBe('editor.action.smartSelect.expand');
    expect(win({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, shiftKey: true }, 'other')).toBe('editor.action.smartSelect.shrink');
  });

  it('CodeMirror 键表不再处理 ⌘I / F8 / 按语法选择(改由注册表分发,可改键);⌃Space 仍是补全自带键(同一命令)', () => {
    const bindings = EditorState.create({ extensions: codeEditorBasicSetup }).facet(keymap).flat();
    for (const run of [selectParentSyntax, nextDiagnosticCommand, selectSyntaxLeft, selectSyntaxRight]) {
      expect(bindings.some((b) => b.run === run || b.shift === run)).toBe(false);
    }
    expect(bindings.filter((b) => b.run === startCompletionCommand).map((b) => b.key ?? b.mac)).toContain('Ctrl-Space');
    const v = mount('/w/a.ts', 'x');
    // jsdom 非 mac:Mod = Ctrl
    expect(keyIn(v, { key: 'i', code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keyIn(v, { key: 'F8', code: 'F8' }).defaultPrevented).toBe(false);
  });

  it('解绑格式化 → ⇧⌥F 不再胜出', () => {
    const v = mount('/w/a.json', '{}', [json()]);
    const e = keyIn(v, { key: 'Ï', code: 'KeyF', altKey: true, shiftKey: true });
    expect(winningCommandFor(e, coApp.commands.getAll(), 'mac', { 'editor.action.formatDocument': '' })?.id).toBeUndefined();
  });
});

describe('格式化文档', () => {
  it('JSON:按当前缩进单位格式化,一次撤销恢复原文', async () => {
    const v = mount('/w/a.json', '{"a":1,"b":[true]}\n', [json(), indentUnit.of('    ')]);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe('{\n    "a": 1,\n    "b": [\n        true\n    ]\n}\n');
    undo(v);
    expect(text(v)).toBe('{"a":1,"b":[true]}\n');
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('只替换变化的部分:文末光标仍在文末', async () => {
    const doc = '{"a":1}\n';
    const v = mount('/w/a.json', doc, [json()], doc.length);
    await run('editor.action.formatDocument');
    expect(v.state.selection.main.head).toBe(v.state.doc.length);
  });

  it('几乎每行都改:细粒度多段修改,光标留在原内容处,别组的位置按段映射不被甩到文首 / 文末(VSCode computeMoreMinimalEdits)', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `    "k${i}":${i}${i < 299 ? ',' : ''}`);
    const doc = `{\n${lines.join('\n')}\n}\n`;
    const lineStart = (d: Text, n: number): number => d.line(n).from;
    const before = Text.of(doc.split('\n'));
    let changes: ChangeSet | undefined;
    const capture = EditorView.updateListener.of((u) => {
      if (u.docChanged) changes = u.changes;
    });
    // 光标在第 20 行(k18)行首缩进之后
    const v = mount('/w/a.json', doc, [json(), indentUnit.of('    '), capture], lineStart(before, 20) + 4);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe(`{\n${lines.map((l) => l.replace('":', '": ')).join('\n')}\n}\n`);
    let segments = 0;
    changes!.iterChanges(() => segments++);
    expect(segments).toBeGreaterThan(1);
    const head = v.state.selection.main.head;
    expect(v.state.doc.lineAt(head).number).toBe(20);
    expect(head - v.state.doc.line(20).from).toBe(4);
    // 另一组在第 150 行(k148)行首的光标:按同一份修改映射后仍在第 150 行行首
    const other = changes!.mapPos(lineStart(before, 150), 1);
    expect(v.state.doc.lineAt(other).number).toBe(150);
    expect(other).toBe(v.state.doc.line(150).from);
    undo(v);
    expect(text(v)).toBe(doc);
  });

  // 第 263 轮:2.3 MB JSON 每行都改约 22 万段,格式化 / 撤销明显变慢。VSCode editorWebWorker.ts computeMoreMinimalEdits:
  // 原文或新文超过 _diffLimit(10 万字符)→ 整段套用,不求差异
  const FORMAT_DIFF_LIMIT = 100_000;
  it.each([
    ['低于上限 → 多段', FORMAT_DIFF_LIMIT - 2000, true],
    ['超过上限 → 单段(不求细粒度差异)', FORMAT_DIFF_LIMIT + 2000, false],
  ])('格式化差异上限 %s', async (_name, size, multi) => {
    const lines: string[] = [];
    // 格式化后每行多一个空格:按格式化结果的长度凑到 size 左右
    for (let i = 0, len = 4; len < size; i++) {
      const l = `    "k${i}":${i}`;
      lines.push(l);
      len += l.length + 3;
    }
    const doc = `{\n${lines.join(',\n')}\n}\n`;
    let changes: ChangeSet | undefined;
    const capture = EditorView.updateListener.of((u) => {
      if (u.docChanged) changes = u.changes;
    });
    const v = mount('/w/big.json', doc, [json(), indentUnit.of('    '), capture]);
    await run('editor.action.formatDocument');
    const formatted = `{\n${lines.map((l) => l.replace('":', '": ')).join(',\n')}\n}\n`;
    expect(text(v)).toBe(formatted);
    expect(Math.max(doc.length, formatted.length) > FORMAT_DIFF_LIMIT).toBe(!multi);
    let segments = 0;
    changes!.iterChanges(() => segments++);
    expect(segments > 1).toBe(multi);
    undo(v);
    expect(text(v)).toBe(doc);
  });

  it('JSON 语法错误 → 提示且不改文档', async () => {
    const v = mount('/w/a.json', '{"a":1 "b":2}', [json()]);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe('{"a":1 "b":2}');
    expect(warn).toHaveBeenCalledWith(t('editor.format.json_syntax_error'));
  });

  it('jsonc / tsconfig.json 有尾逗号 → 照常格式化,尾逗号保留(VSCode jsonc-parser format)', async () => {
    const v = mount('/w/tsconfig.json', '{"a":[1,],}', [json()]);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe('{\n  "a": [\n    1,\n  ],\n}');
    expect(warn).not.toHaveBeenCalled();
  });

  it('其它语言 → 「没有格式化程序」提示(含语言名),不改文档;纯文本为 plaintext', async () => {
    const v = mount('/w/a.ts', 'let  a=1', [javascript({ typescript: true })]);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe('let  a=1');
    expect(info).toHaveBeenLastCalledWith(t('editor.format.no_formatter', { name: 'typescript' }));
    useEditorStore.getState().unregisterView('/w/a.ts', v);
    mount('/w/b.txt', 'x');
    useEditorStore.getState().switchTab('/w/b.txt');
    await run('editor.action.formatDocument');
    expect(info).toHaveBeenLastCalledWith(t('editor.format.no_formatter', { name: 'plaintext' }));
    expect(t('editor.format.no_formatter', { name: 'plaintext' })).toContain('plaintext');
  });

  it('只读文档不格式化', async () => {
    const v = mount('/w/a.json', '{"a":1}', [json(), EditorState.readOnly.of(true)]);
    await run('editor.action.formatDocument');
    expect(text(v)).toBe('{"a":1}');
  });
});

describe('没有语言服务的命令:提示而不静默', () => {
  it('F2 重命名 → No result', async () => {
    mount('/w/a.ts', 'foo');
    await run('editor.action.rename');
    expect(info).toHaveBeenCalledWith(t('editor.rename.no_result'));
  });

  it('F12 转到定义 → No definition found for 光标处单词;不在单词上 → No definition found', async () => {
    const v = mount('/w/a.ts', 'foo  bar', [], 1);
    await run('editor.action.revealDefinition');
    expect(info).toHaveBeenLastCalledWith(t('editor.definition.none_for', { name: 'foo' }));
    v.dispatch({ selection: EditorSelection.cursor(4) });
    await run('editor.action.revealDefinition');
    expect(info).toHaveBeenLastCalledWith(t('editor.definition.none'));
  });

  it('⌘. 快速修复 → No code actions available', async () => {
    mount('/w/a.ts', 'foo');
    await run('editor.action.quickFix');
    expect(info).toHaveBeenCalledWith(t('editor.quick_fix.none'));
  });

  it('F8 没有诊断 → No problems', async () => {
    mount('/w/a.ts', 'foo');
    await run('editor.action.marker.nextInFiles');
    expect(info).toHaveBeenCalledWith(t('editor.problems.none'));
  });

  it('英文文案对齐 VSCode(引号按本项目 catalog 风格用弯引号),三语齐全', () => {
    expect(en['editor.definition.none_for']).toBe('No definition found for “{name}”');
    expect(en['editor.definition.none']).toBe('No definition found');
    expect(en['editor.quick_fix.none']).toBe('No code actions available');
    expect(en['editor.format.no_formatter']).toBe('There is no formatter for “{name}” files installed.');
    for (const k of ['editor.rename.no_result', 'editor.problems.none', 'editor.format.json_syntax_error'] as const) {
      expect(zh[k]).toBeTruthy();
      expect(ko[k]).toBeTruthy();
    }
  });
});

describe('扩展 / 收缩选区', () => {
  const sel = (v: EditorView): [number, number] => [v.state.selection.main.from, v.state.selection.main.to];

  it('扩展到上一层语法节点,收缩逐级退回', async () => {
    const doc = 'f(a + b);';
    const v = mount('/w/a.js', doc, [javascript()], 2);
    await run('editor.action.smartSelect.expand');
    const first = sel(v);
    expect(first).toEqual([2, 3]);
    await run('editor.action.smartSelect.expand');
    const second = sel(v);
    expect(second[0] <= first[0] && second[1] >= first[1] && (second[0] < first[0] || second[1] > first[1])).toBe(true);
    await run('editor.action.smartSelect.shrink');
    expect(sel(v)).toEqual(first);
    await run('editor.action.smartSelect.shrink');
    expect(sel(v)).toEqual([2, 2]);
    await run('editor.action.smartSelect.shrink');
    expect(sel(v)).toEqual([2, 2]);
  });

  /** 连续扩展 n 次,记下每次选中的文字。 */
  async function expandSteps(v: EditorView, n: number): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      await run('editor.action.smartSelect.expand');
      out.push(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to));
    }
    return out;
  }

  it('字符串里:先单词,再引号内部,再连引号(VSCode 单词提供者总在)', async () => {
    const doc = "const s = 'hello world';";
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('lo world'));
    expect(await expandSteps(v, 3)).toEqual(['hello', 'hello world', "'hello world'"]);
  });

  // 第 84 轮:光标贴在标识符末尾、后面紧跟 ( / < / { —— 起点正好在光标处的参数列表 / 块排在单词前,与单词互不包含,单词两级被丢掉
  it.each([
    ['fooBar(a, b);', 6, ['Bar', 'fooBar', 'fooBar(a, b)']],
    ['a.foo(b);', 5, ['foo', 'a.foo', 'a.foo(b)']],
    ['if (a) x; else{ b }', 14, ['else']],
    ['fooBar<T>(a);', 6, ['Bar', 'fooBar']],
  ])('光标在标识符末尾、紧跟括号:第一步仍是(子)单词 %j', async (doc, at, want) => {
    const v = mount('/w/s.ts', doc, [javascript({ typescript: true })], at);
    expect(await expandSteps(v, want.length)).toEqual(want);
  });

  // 选区已伸出光标处的单词(反向选中 `(a`,head 贴在 fooBar 末尾):照旧先到括号这一级
  it('非空选区伸出了 head 处的单词:不丢与该单词交叉的候选', async () => {
    const doc = 'fooBar(a, b);';
    const v = mount('/w/t.ts', doc, [javascript({ typescript: true })], 8, 6);
    expect(await expandSteps(v, 2)).toEqual(['(a, b)', 'fooBar(a, b)']);
  });

  it('注释里:先单词,不直接选整行注释', async () => {
    const doc = 'let a = 1; // hello world';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('llo'));
    expect(await expandSteps(v, 2)).toEqual(['hello', '// hello world']);
  });

  it('括号:子词 → 单词 → 括号内部 → 连括号;收缩逐级退回', async () => {
    const doc = 'foo(barBaz, qux);';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('rBaz'));
    expect(await expandSteps(v, 4)).toEqual(['bar', 'barBaz', 'barBaz, qux', '(barBaz, qux)']);
    await run('editor.action.smartSelect.shrink');
    await run('editor.action.smartSelect.shrink');
    expect(sel(v)).toEqual([4, 10]);
  });

  // 选区合并后 mainIndex 是合并后的下标,此前拿它指链:缩回后主光标换成了第一个(VSCode 按原选区顺序 setSelections,主光标不变)
  it('多光标扩展到合并再缩回 → 主光标仍是原来那个', async () => {
    const doc = "f('aa bb', cc)";
    const v = mount('/w/a.js', doc, [javascript()]);
    const at = (w: string) => EditorSelection.cursor(doc.indexOf(w) + 1);
    v.dispatch({ selection: EditorSelection.create([at('aa'), at('bb'), at('cc')], 2) });
    for (let i = 0; i < 2; i++) await run('editor.action.smartSelect.expand');
    expect(v.state.selection.ranges).toHaveLength(1);
    for (let i = 0; i < 2; i++) await run('editor.action.smartSelect.shrink');
    expect(v.state.selection.ranges).toHaveLength(3);
    const main = v.state.selection.main;
    expect(doc.slice(main.from, main.to) || main.head).toBe(doc.indexOf('cc') + 1);
  });

  it('字符串里的括号不参与配对', async () => {
    const doc = 'g(")", xy);';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('y'));
    expect(await expandSteps(v, 3)).toEqual(['xy', '")", xy', '(")", xy)']);
  });

  it('光标所在字符串里的不配对括号也不参与配对(VSCode 括号提供者不计字符串 / 注释里的括号)', async () => {
    const doc = 'log("see (details", x);';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('tails'));
    expect(await expandSteps(v, 4)).toEqual(['details', 'see (details', '"see (details"', '"see (details", x']);
  });

  it('模板字符串的插值是代码:其中的括号照常配对,字符串正文里的不算', async () => {
    const doc = 'const s = `see (${g(xx, y)}`;';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('xx') + 1);
    expect(await expandSteps(v, 3)).toEqual(['xx', 'xx, y', '(xx, y)']);
  });

  it('旧式模式(Shell)也认得字符串 / 注释:其中的括号不参与配对', async () => {
    const shell = await languages.find((l) => l.name === 'Shell')!.load();
    const doc = 'f(a ")" b) # x ( y';
    const v = mount('/w/a.sh', doc, [shell], doc.indexOf('b)'));
    expect(await expandSteps(v, 3)).toEqual(['b', 'a ")" b', '(a ")" b)']);
  });

  it('JSON 键、HTML 属性值也有「引号内部」一级', async () => {
    const jsonDoc = '{"first name": 1}';
    const j = mount('/w/a.json', jsonDoc, [json()], jsonDoc.indexOf('rst'));
    expect(await expandSteps(j, 3)).toEqual(['first', 'first name', '"first name"']);
    const htmlDoc = '<a title="hello world">x</a>';
    const h = mount('/w/a.html', htmlDoc, [html()], htmlDoc.indexOf('llo'));
    expect(await expandSteps(h, 3)).toEqual(['hello', 'hello world', '"hello world"']);
  });

  it('高亮规则看上下文时按节点实例判断(YAML 带引号的键是 propertyName、值是 string):先打开键带引号的文档也不配对值里的括号', async () => {
    // 同一进程先后打开两个 YAML:第一个文档里第一个带引号的标量是键;两个文档里字符串值中的 ( ) 都不参与配对
    const a = '"k": 1\nv: "("\nx: 1\nw: ")"';
    const va = mount('/w/a.yaml', a, [yaml()], a.indexOf('x: 1') + 3);
    const stepsA = await expandSteps(va, 6);
    const b = 'v: "("\nx: 1\nw: ")"';
    const vb = mount('/w/b.yaml', b, [yaml()], b.indexOf('x: 1') + 3);
    const stepsB = await expandSteps(vb, 6);
    expect(stepsA).toEqual(['1', 'x: 1', a, a, a, a]);
    expect(stepsB).toEqual(['1', 'x: 1', b, b, b, b]);
  });

  it('先见过带引号的键,未闭合的带引号值仍是字符串:其中的括号不参与配对(结论不沿用同类型节点在键上下文的)', async () => {
    // 键 / 值都是 QuotedLiteral,键按 propertyName 规则只因「首尾同引号」才算非代码;未闭合的值没有这条兜底,只能靠它自己的
    // string 规则 —— 若按节点类型缓存键上下文的结论,值里的 `)` 会和前面的 `(` 配对
    const a = '"k": 1';
    const va = mount('/w/a.yaml', a, [yaml()], 1);
    expect(await expandSteps(va, 2)).toEqual(['k', '"k"']);
    const b = 'f: (\ng: 1\nv: "a)';
    const vb = mount('/w/b.yaml', b, [yaml()], b.indexOf('g: 1') + 3);
    expect(await expandSteps(vb, 4)).toEqual(['1', 'g: 1', b, b]);
  });

  it('非代码判定按节点实例的高亮规则,不按节点类型缓存:同类型节点作键 / 作值,两种先后顺序结论都各自正确', () => {
    // 合成语法:Lit 作键(Key/Lit)是 propertyName(记号,首尾同引号 → 非代码、字符串类),作值是 content(正文 → 代码)。
    // 每种顺序用新的节点类型与规则对象,先见到哪种上下文都不能影响另一种
    const doc = Text.of(['"(a" "(a"']);
    const judge = (keyFirst: boolean): boolean[][] => {
      const types = ['Doc', 'Key', 'Lit'].map((name, id) => NodeType.define({ id, name, top: id === 0 }));
      const nodeSet = new NodeSet(types).extend(styleTags({ 'Key/Lit': tags.propertyName, Lit: tags.content }));
      // 后序缓冲:[类型, 起, 止, 子树大小 × 4]
      const buffer = keyFirst ? [2, 0, 4, 4, 1, 0, 4, 8, 2, 5, 9, 4] : [2, 0, 4, 4, 2, 5, 9, 4, 1, 5, 9, 8];
      const tree = Tree.build({ buffer, nodeSet, topID: 0, length: doc.length });
      const out: boolean[][] = [];
      tree.iterate({
        enter: (n) => {
          if (n.name === 'Lit') out.push([n.from === (keyFirst ? 0 : 5), isNonCodeNode(doc, n), isStringLikeNode(doc, n)]);
        },
      });
      return out;
    };
    // [是否作键, 非代码, 字符串类]
    expect(judge(true)).toEqual([[true, true, true], [false, false, false]]);
    expect(judge(false)).toEqual([[false, false, false], [true, true, true]]);
  });

  it('正则里的括号不参与配对(VSCode ignoreBracketsInToken 含 RegEx)', async () => {
    const doc = 'f(/\\)/, xy);';
    const v = mount('/w/a.js', doc, [javascript()], doc.indexOf('y'));
    expect(await expandSteps(v, 3)).toEqual(['xy', '/\\)/, xy', '(/\\)/, xy)']);
    const doc2 = 'g(a, /[(]/, xy);';
    const w = mount('/w/b.js', doc2, [javascript()], doc2.indexOf('y'));
    expect(await expandSteps(w, 3)).toEqual(['xy', 'a, /[(]/, xy', '(a, /[(]/, xy)']);
  });

  it('JSON 键(带引号)里的括号不参与配对(VSCode 键的作用域含 string)', async () => {
    const doc = '{"f(": 1, "g)": 2}';
    const v = mount('/w/a.json', doc, [json()], doc.indexOf('1') + 1);
    expect(await expandSteps(v, 4)).toEqual(['1', '"f(": 1', '"f(": 1, "g)": 2', doc]);
  });

  it('首尾恰好是引号的普通文字(Markdown 段落、HTML 正文)没有「引号内部」一级', async () => {
    const md = "'Tis said and 'twas'";
    const m = mount('/w/a.md', md, [markdown()], md.indexOf('aid'));
    expect(await expandSteps(m, 2)).toEqual(['said', md]);
    const htmlDoc = "<p>'Tis said and 'twas'</p>";
    const h = mount('/w/a.html', htmlDoc, [html()], htmlDoc.indexOf('aid'));
    expect(await expandSteps(h, 2)).toEqual(['said', "'Tis said and 'twas'"]);
  });

  it('Markdown 行内代码里的括号不参与配对(VSCode markup.inline.raw.string)', async () => {
    const doc = 'a (b `)` cd) e';
    const v = mount('/w/a.md', doc, [markdown()], doc.indexOf('cd') + 1);
    expect(await expandSteps(v, 3)).toEqual(['cd', 'b `)` cd', '(b `)` cd)']);
  });

  it('左括号独占一行、上一行只有一个非空白字符且与它同列 → 照 VSCode 加「从上一行起」一级', async () => {
    const doc = 'x\n{\n  a\n}\ny';
    const v = mount('/w/a.txt', doc, [], doc.indexOf('a'));
    expect(await expandSteps(v, 6)).toContain('x\n{\n  a\n}');
  });

  it('多光标首次扩展共享扫描:22 万字符 1000 个光标不卡,结果与单光标一致', async () => {
    const line = 'call(alpha, [beta, gamma], { delta: "e(f" });\n';
    const doc = line.repeat(Math.ceil(220_000 / line.length));
    const lines = doc.length / line.length;
    const step = Math.floor(lines / 1000);
    const cursors = Array.from({ length: 1000 }, (_, i) => EditorSelection.cursor(i * step * line.length + line.indexOf('mma')));
    const v = mount('/w/a.js', doc, [javascript()]);
    v.dispatch({ selection: EditorSelection.create(cursors) });
    const ms = await cpuMsAsync(() => run('editor.action.smartSelect.expand'));
    // 实测约 190ms(其中候选计算约 70ms,其余是 1000 个选区的派发与视图更新);修复前约 5s
    expect(ms).toBeLessThan(400);
    for (let i = 0; i < 2; i++) await run('editor.action.smartSelect.expand');
    const at = (k: number) => v.state.sliceDoc(v.state.selection.ranges[k]!.from, v.state.selection.ranges[k]!.to);
    expect([at(0), at(500), at(999)]).toEqual(Array(3).fill('[beta, gamma]'));
  });

  it('纯文本(无语言)也能扩展:单词 → 括号内部 → 连括号 → 整个文档', async () => {
    const doc = 'see (foo bar) now';
    const v = mount('/w/a.txt', doc, [], doc.indexOf('oo'));
    expect(await expandSteps(v, 5)).toEqual(['foo', 'foo bar', '(foo bar)', doc, doc]);
  });

  it('期间选区被别的操作改变 → 收缩无效果', async () => {
    const v = mount('/w/a.js', 'f(a + b);', [javascript()], 2);
    await run('editor.action.smartSelect.expand');
    v.dispatch({ selection: EditorSelection.cursor(7) });
    await run('editor.action.smartSelect.shrink');
    expect(sel(v)).toEqual([7, 7]);
  });
});
