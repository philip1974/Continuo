// @vitest-environment jsdom
// BDD: editor-merge-conflict / 视图:冲突行着色 + 行尾说明、CodeLens 三个动作(点击替换、一步撤销)、设置关闭即消失、
// 全部解决后消失、命令(accept / accept.all / next / previous)、命令面板登记、大文档只装饰可视范围
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, undo } from '@codemirror/commands';

const h = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('@/notifications/notify', () => ({ notify: { warn: h.warn, error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

import {
  MERGE_CONFLICT_RUNNERS,
  conflictReveal,
  mergeConflicts,
  mergeConflictsOf,
} from '../../panels/Editor/codemirror-merge-conflict';
import { editorTextCommandSpecs } from '../../panels/Editor/editor-text-commands';
import { setLocale } from '../../i18n';
import { bracketPairColorization } from '../../panels/Editor/codemirror-bracket-colorization';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { cpuMs } from '../_helpers/cpu-time';

const CONFLICT = ['a', '<<<<<<< HEAD', 'mine', '=======', 'theirs', '>>>>>>> feature', 'z'].join('\n');

let settings = { decorators: true, codeLens: true };
const listeners = new Set<() => void>();
const opts = {
  decorators: () => settings.decorators,
  codeLens: () => settings.codeLens,
  subscribe: (cb: () => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
const views: EditorView[] = [];
function mk(doc: string, pos = 0): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [history(), mergeConflicts(opts)] }),
  });
  views.push(view);
  return view;
}
const lineClass = (view: EditorView, text: string) =>
  [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].find((l) => l.textContent?.startsWith(text))?.className ?? '';
const actions = (view: EditorView) => [...view.dom.querySelectorAll<HTMLElement>('.cm-merge-lens-action')];

beforeEach(() => {
  settings = { decorators: true, codeLens: true };
  setLocale('en');
  h.warn.mockReset();
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
});
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('着色', () => {
  it('标记行 / 内容行 / 分隔线各自的类;标记行尾带「(Current Change)」/「(Incoming Change)」', () => {
    const view = mk(CONFLICT);
    expect(lineClass(view, '<<<<<<<')).toContain('cm-merge-current-header');
    expect(lineClass(view, 'mine')).toContain('cm-merge-current-content');
    expect(lineClass(view, '=======')).toContain('cm-merge-splitter');
    expect(lineClass(view, 'theirs')).toContain('cm-merge-incoming-content');
    expect(lineClass(view, '>>>>>>>')).toContain('cm-merge-incoming-header');
    expect(lineClass(view, 'a')).not.toContain('cm-merge');
    expect(lineClass(view, 'z')).not.toContain('cm-merge');
    const labels = [...view.contentDOM.querySelectorAll('.cm-merge-header-label')].map((e) => e.textContent);
    expect(labels).toEqual([' (Current Change)', ' (Incoming Change)']);
  });

  it('diff3 共同祖先行', () => {
    const view = mk('<<<<<<< a\no\n||||||| base\nb\n=======\nt\n>>>>>>> c\n');
    expect(lineClass(view, '|||||||')).toContain('cm-merge-common-header');
    expect(lineClass(view, 'b')).toContain('cm-merge-common-content');
  });

  it('merge-conflict.decorators.enabled 关 → 着色消失(CodeLens 仍在);再开 → 恢复', () => {
    const view = mk(CONFLICT);
    settings.decorators = false;
    for (const l of listeners) l();
    expect(view.contentDOM.querySelector('.cm-line[class*="cm-merge-"]')).toBeNull();
    expect(actions(view)).toHaveLength(3);
    settings.decorators = true;
    for (const l of listeners) l();
    expect(lineClass(view, 'mine')).toContain('cm-merge-current-content');
  });
});

describe('CodeLens(冲突首行上方)', () => {
  it('三个动作(VSCode 文案);点击接受 → 整块替换,一次撤销恢复', () => {
    const view = mk(CONFLICT);
    expect(actions(view).map((a) => a.textContent)).toEqual(['Accept Current Change', 'Accept Incoming Change', 'Accept Both Changes']);
    expect(actions(view).every((a) => a.getAttribute('role') === 'button')).toBe(true);
    // 部件在 `<<<<<<<` 行之前
    const lens = view.dom.querySelector('.cm-merge-lens')!;
    expect(lens.nextElementSibling?.textContent?.startsWith('<<<<<<<')).toBe(true);

    actions(view)[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(view.state.doc.toString()).toBe('a\ntheirs\nz');
    // 全部解决 → 着色与 CodeLens 消失
    expect(actions(view)).toHaveLength(0);
    expect(view.contentDOM.querySelector('.cm-line[class*="cm-merge-"]')).toBeNull();
    undo(view);
    expect(view.state.doc.toString()).toBe(CONFLICT);
  });

  it('焦点在编辑器外(如资源管理器)时点接受 → 编辑器获焦(随后 ⌘Z 撤销的是这次接受);mousedown 不移动光标', () => {
    const view = mk(CONFLICT, 1);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(view.hasFocus).toBe(false);
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    actions(view)[1]!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    actions(view)[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(view.state.doc.toString()).toBe('a\ntheirs\nz');
    expect(view.hasFocus).toBe(true);
    expect(view.state.selection.main.head).toBe(1);
  });

  it('点接受不把视图滚到光标处(VSCode commitEdit 不 reveal);键盘命令(光标在冲突内)仍把光标带进视野', () => {
    const scrolls: boolean[] = [];
    const record = EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) if (tr.docChanged) scrolls.push(tr.scrollIntoView);
    });
    const view = mk(`${CONFLICT}\n${CONFLICT}`, 0);
    view.dispatch({ effects: StateEffect.appendConfig.of(record) });
    actions(view)[4]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(view.state.doc.toString()).toBe(`${CONFLICT}\na\ntheirs\nz`);
    expect(view.state.selection.main.head).toBe(0);
    view.dispatch({ selection: EditorSelection.cursor(CONFLICT.indexOf('mine')) });
    MERGE_CONFLICT_RUNNERS['merge-conflict.accept.current']!(view);
    expect(scrolls).toEqual([false, true]);
  });

  it('多个冲突:点哪个接受哪个', () => {
    const view = mk(`${CONFLICT}\n${CONFLICT}`);
    expect(actions(view)).toHaveLength(6);
    actions(view)[3]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(view.state.doc.toString()).toBe(`${CONFLICT}\na\nmine\nz`);
  });

  it('保留双方 = 当前 + 传入', () => {
    const view = mk(CONFLICT);
    actions(view)[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(view.state.doc.toString()).toBe('a\nmine\ntheirs\nz');
  });

  it('merge-conflict.codeLens.enabled 关 → 没有动作(着色仍在);只读文档不显示', () => {
    const view = mk(CONFLICT);
    settings.codeLens = false;
    for (const l of listeners) l();
    expect(actions(view)).toHaveLength(0);
    expect(lineClass(view, 'mine')).toContain('cm-merge-current-content');
    settings.codeLens = true;
    const ro = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: CONFLICT, extensions: [EditorState.readOnly.of(true), mergeConflicts(opts)] }),
    });
    views.push(ro);
    expect(actions(ro)).toHaveLength(0);
  });
});

describe('命令(VSCode merge-conflict.*)', () => {
  const run = (view: EditorView, id: string) => MERGE_CONFLICT_RUNNERS[id]!(view);

  it('accept.current / incoming / both 作用于光标所在冲突;不在冲突内 → 提示', () => {
    const view = mk(CONFLICT, CONFLICT.indexOf('mine'));
    run(view, 'merge-conflict.accept.incoming');
    expect(view.state.doc.toString()).toBe('a\ntheirs\nz');
    const v2 = mk(CONFLICT, 0);
    run(v2, 'merge-conflict.accept.current');
    expect(v2.state.doc.toString()).toBe(CONFLICT);
    expect(h.warn).toHaveBeenCalledWith('Editor cursor is not within a merge conflict');
  });

  it('accept.all-* 一次编辑接受全部(一次撤销);无冲突 → 提示', () => {
    const view = mk(`${CONFLICT}\n${CONFLICT}`);
    run(view, 'merge-conflict.accept.all-current');
    expect(view.state.doc.toString()).toBe('a\nmine\nz\na\nmine\nz');
    undo(view);
    expect(mergeConflictsOf(view.state)).toHaveLength(2);
    run(view, 'merge-conflict.accept.all-both');
    expect(view.state.doc.toString()).toBe('a\nmine\ntheirs\nz\na\nmine\ntheirs\nz');
    run(view, 'merge-conflict.accept.all-incoming');
    expect(h.warn).toHaveBeenCalledWith('No merge conflicts found in this file');
  });

  it('next / previous 把光标移到冲突首行;只有一个且已在其中 → 提示', () => {
    const doc = `${CONFLICT}\n${CONFLICT}`;
    const view = mk(doc, 0);
    const [c1, c2] = mergeConflictsOf(view.state);
    run(view, 'merge-conflict.next');
    expect(view.state.selection.main.head).toBe(c1!.from);
    run(view, 'merge-conflict.next');
    expect(view.state.selection.main.head).toBe(c2!.from);
    run(view, 'merge-conflict.next');
    expect(view.state.selection.main.head).toBe(c1!.from);
    run(view, 'merge-conflict.previous');
    expect(view.state.selection.main.head).toBe(c2!.from);
    const one = mk(CONFLICT, 3);
    run(one, 'merge-conflict.next');
    expect(h.warn).toHaveBeenCalledWith('No other merge conflicts within this file');
  });

  // 第 171 轮 B 组:此前总是 scrollIntoView(from, center),目标已在视野内也把它滚到正中
  it('next / previous 照 VSCode revealRange Default:目标冲突整块已可见 → 只移光标不滚动;不可见 → 带滚动', () => {
    const effects: number[] = [];
    const record = EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) if (tr.selection) effects.push(tr.effects.length);
    });
    const view = mk(`${CONFLICT}\n${CONFLICT}`, 0);
    view.dispatch({ effects: StateEffect.appendConfig.of(record) });
    const height = vi.spyOn(view.scrollDOM, 'clientHeight', 'get').mockReturnValue(100_000);
    run(view, 'merge-conflict.next');
    run(view, 'merge-conflict.next');
    run(view, 'merge-conflict.previous');
    expect(effects).toEqual([0, 0, 0]);
    height.mockReturnValue(1);
    run(view, 'merge-conflict.next');
    expect(effects[3]).toBeGreaterThan(0);
  });

  it('conflictReveal:可见不滚;在上方 / 比可视区高 → 顶对齐;在下方 → 底对齐(最小滚动)', () => {
    const vis = { top: 100, bottom: 300 };
    expect(conflictReveal({ top: 100, bottom: 300 }, vis)).toBe('none');
    expect(conflictReveal({ top: 120, bottom: 200 }, vis)).toBe('none');
    expect(conflictReveal({ top: 50, bottom: 150 }, vis)).toBe('start');
    expect(conflictReveal({ top: 250, bottom: 350 }, vis)).toBe('end');
    expect(conflictReveal({ top: 400, bottom: 500 }, vis)).toBe('end');
    expect(conflictReveal({ top: 400, bottom: 700 }, vis)).toBe('start');
    expect(conflictReveal({ top: 50, bottom: 350 }, vis)).toBe('start');
  });

  it('进命令面板:VSCode 同名 id、类别「Merge Conflict」、无默认键(VSCode 不绑键)', () => {
    const specs = editorTextCommandSpecs('mac').filter((s) => s.id.startsWith('merge-conflict.'));
    expect(specs.map((s) => s.id).sort()).toEqual(
      [
        'merge-conflict.accept.all-both',
        'merge-conflict.accept.all-current',
        'merge-conflict.accept.all-incoming',
        'merge-conflict.accept.both',
        'merge-conflict.accept.current',
        'merge-conflict.accept.incoming',
        'merge-conflict.next',
        'merge-conflict.previous',
      ].sort(),
    );
    for (const s of specs) {
      expect(s.category).toBe('Merge Conflict');
      expect(s.categoryKey).toBe('commands.merge_conflict.category');
      expect(s.hotkey).toBeUndefined();
    }
    expect(specs.find((s) => s.id === 'merge-conflict.accept.all-current')?.title).toBe('Accept All Current');
  });
});

describe('共存', () => {
  it('与括号着色同一行共存;冲突内容可折叠,折叠后其余行照常着色', async () => {
    const doc = ['<<<<<<< HEAD', 'f((1));', 'g(2);', '=======', 'h([3]);', '>>>>>>> b', ''].join('\n');
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        extensions: [javascript({ typescript: true }), codeFolding(), bracketPairColorization({ enabled: () => true }), mergeConflicts(opts)],
      }),
    });
    views.push(view);
    expect(lineClass(view, 'f((1))')).toContain('cm-merge-current-content');
    // 括号着色依赖语法树:首帧的解析有时间片,高负载下没解析完,其余在空闲时继续、解析完再着色 → 等到解析完成
    await vi.waitFor(() => expect(view.contentDOM.querySelector('.cm-merge-current-content .cm-bracket-1')).not.toBeNull(), {
      timeout: 5_000,
    });
    const line2 = view.state.doc.line(2);
    view.dispatch({ effects: foldEffect.of({ from: line2.to, to: view.state.doc.line(3).to }) });
    expect(foldedRanges(view.state).size).toBe(1);
    expect(lineClass(view, 'h([3])')).toContain('cm-merge-incoming-content');
    expect(actions(view)).toHaveLength(3);
  });
});

describe('三语', () => {
  it.each([
    ['zh', ['接受当前更改', '接受传入的更改', '保留双方更改'], '（当前更改）'],
    ['ko', ['현재 변경 사항 수락', '수신 변경 사항 수락', '두 변경 사항 모두 수락'], '(현재 변경 사항)'],
  ] as const)('%s', (locale, lens, label) => {
    setLocale(locale);
    const view = mk(CONFLICT);
    expect(actions(view).map((a) => a.textContent)).toEqual(lens);
    expect(view.contentDOM.querySelector('.cm-merge-header-label')?.textContent).toBe(` ${label}`);
  });
});

describe('大文档', () => {
  it('只装饰可视范围的行;不含冲突的大文档输入不重扫', () => {
    const body = Array.from({ length: 50_000 }, (_, i) => `const v${i} = ${i};`).join('\n');
    const many = Array.from({ length: 200 }, () => CONFLICT).join('\n');
    const view = mk(`${many}\n${body}`);
    expect(mergeConflictsOf(view.state)).toHaveLength(200);
    const decorated = view.contentDOM.querySelectorAll('.cm-line[class*="cm-merge-"]').length;
    expect(decorated).toBeGreaterThan(0);
    // 200 个冲突共 1000 行冲突行;可视范围外的不建
    expect(decorated).toBeLessThan(1000);

    const plain = mk(body);
    const before = mergeConflictsOf(plain.state);
    const perKey =
      cpuMs(() => {
        for (let i = 0; i < 50; i++) plain.dispatch({ changes: { from: 0, insert: 'x' } });
      }) / 50;
    expect(mergeConflictsOf(plain.state)).toBe(before);
    expect(perKey).toBeLessThan(50);
  });
});
