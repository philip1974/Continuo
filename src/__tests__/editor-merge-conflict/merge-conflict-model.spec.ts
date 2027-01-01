// BDD: editor-merge-conflict / 冲突区间、接受语义、增量重扫、光标所在冲突与跳转(VSCode mergeConflictParser / documentMergeConflict /
// commandHandler / documentTracker)
import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, Text } from '@codemirror/state';
import {
  conflictAtCursor,
  conflictForNavigation,
  conflictResolution,
  mergeConflictField,
  mergeConflictsOf,
  onlyPlainLinesChanged,
  scanDocConflicts,
  type MergeCommitType,
} from '../../panels/Editor/codemirror-merge-conflict';

const CONFLICT = ['a', '<<<<<<< HEAD', 'mine', '=======', 'theirs', '>>>>>>> feature', 'z'].join('\n');
const DIFF3 = ['<<<<<<< ours', 'o1', '||||||| base', 'b1', '=======', 't1', 't2', '>>>>>>> theirs', ''].join('\n');

const doc = (s: string) => Text.of(s.split('\n'));
const apply = (s: string, type: MergeCommitType, index = 0): string => {
  const d = doc(s);
  const c = scanDocConflicts(d)[index]!;
  return EditorState.create({ doc: d }).update({ changes: conflictResolution(d, c, type) }).state.doc.toString();
};

describe('冲突区间', () => {
  it('range = `<<<<<<<` 行首到 `>>>>>>>` 行含换行;内容 = 标记行之后到下一标记行行首', () => {
    const d = doc(CONFLICT);
    const [c] = scanDocConflicts(d);
    expect(d.sliceString(c!.from, c!.to)).toBe('<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\n');
    expect(d.sliceString(c!.current.headerFrom, c!.current.headerTo)).toBe('<<<<<<< HEAD');
    expect(d.sliceString(c!.current.contentFrom, c!.current.contentTo)).toBe('mine\n');
    expect(d.sliceString(c!.splitterFrom, c!.splitterTo)).toBe('=======');
    expect(d.sliceString(c!.incoming.contentFrom, c!.incoming.contentTo)).toBe('theirs\n');
    expect(d.sliceString(c!.incoming.headerFrom, c!.incoming.headerTo)).toBe('>>>>>>> feature');
  });

  it('diff3:共同祖先区段在当前与分隔线之间', () => {
    const d = doc(DIFF3);
    const [c] = scanDocConflicts(d);
    expect(d.sliceString(c!.current.contentFrom, c!.current.contentTo)).toBe('o1\n');
    expect(c!.commonAncestors).toHaveLength(1);
    const a = c!.commonAncestors[0]!;
    expect(d.sliceString(a.headerFrom, a.headerTo)).toBe('||||||| base');
    expect(d.sliceString(a.contentFrom, a.contentTo)).toBe('b1\n');
    expect(d.sliceString(c!.incoming.contentFrom, c!.incoming.contentTo)).toBe('t1\nt2\n');
  });

  it('`>>>>>>>` 在最后一行(无换行):range 到行尾', () => {
    const d = doc('<<<<<<< a\nx\n=======\ny\n>>>>>>> b');
    const [c] = scanDocConflicts(d);
    expect(c!.to).toBe(d.length);
  });

  it('不完整(无分隔线)不算;没有标记 → 空', () => {
    expect(scanDocConflicts(doc('<<<<<<< a\nx\n>>>>>>> b'))).toEqual([]);
    expect(scanDocConflicts(doc('plain\ntext'))).toEqual([]);
  });
});

describe('接受(VSCode DocumentMergeConflict.applyEdit)', () => {
  it('当前 / 传入 / 两者', () => {
    expect(apply(CONFLICT, 'current')).toBe('a\nmine\nz');
    expect(apply(CONFLICT, 'incoming')).toBe('a\ntheirs\nz');
    expect(apply(CONFLICT, 'both')).toBe('a\nmine\ntheirs\nz');
  });

  it('diff3:共同祖先丢弃', () => {
    expect(apply(DIFF3, 'current')).toBe('o1\n');
    expect(apply(DIFF3, 'incoming')).toBe('t1\nt2\n');
    expect(apply(DIFF3, 'both')).toBe('o1\nt1\nt2\n');
  });

  it('选中一侧只剩一个空行 → 整块删掉(isNewlineOnly)', () => {
    const s = 'x\n<<<<<<< a\n\n=======\ny\n>>>>>>> b\nz';
    expect(apply(s, 'current')).toBe('x\nz');
    expect(apply(s, 'incoming')).toBe('x\ny\nz');
  });

  it('一侧为空(标记行紧接):接受该侧 = 删除整块', () => {
    expect(apply('<<<<<<< a\n=======\ny\n>>>>>>> b\n', 'current')).toBe('');
  });

  it('CRLF 文档按 \\r\\n 换行', () => {
    const state = EditorState.create({ doc: CONFLICT.replace(/\n/g, '\r\n') });
    const [c] = mergeConflictsOf(EditorState.create({ doc: state.doc, extensions: mergeConflictField }));
    expect(c).toBeDefined();
    expect(state.update({ changes: conflictResolution(state.doc, c!, 'incoming') }).state.sliceDoc()).toBe('a\ntheirs\nz');
  });
});

describe('增量重扫(VSCode documentTracker conflictFreeVersions + mayHaveAddedConflict)', () => {
  const big = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');

  it('无冲突的文档:单处短输入不重扫(同一引用)', () => {
    const s0 = EditorState.create({ doc: big, extensions: mergeConflictField });
    const before = s0.field(mergeConflictField);
    const s1 = s0.update({ changes: { from: 10, insert: 'x' } }).state;
    expect(s1.field(mergeConflictField)).toBe(before);
  });

  it('输入凑成标记 / 粘贴多行冲突 → 重扫出冲突', () => {
    let s = EditorState.create({ doc: 'a\n<<<<<<< x\nm\n=======\nt\n>>>>>> y\n', extensions: mergeConflictField });
    expect(mergeConflictsOf(s)).toHaveLength(0);
    // 补上 `>>>>>>>` 的最后一个 `>`(新标记跨越改动起点)
    const pos = s.doc.toString().indexOf('>>>>>> y');
    s = s.update({ changes: { from: pos, insert: '>' } }).state;
    expect(mergeConflictsOf(s)).toHaveLength(1);
    const pasted = EditorState.create({ doc: 'top\n', extensions: mergeConflictField }).update({
      changes: { from: 4, insert: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n' },
    }).state;
    expect(mergeConflictsOf(pasted)).toHaveLength(1);
  });

  // VSCode 只对连标记都没有的文档(containsConflict 为假)走快路径;有标记但没成块的文档每次都整篇扫。此前这类文档同样走快路径:
  // 补全分隔线 / 撤销删掉的 `=` 后冲突不出现
  it('有标记但没成块的文档:补全分隔线、删掉打断的嵌套标记 → 冲突出现', () => {
    const doc = 'a\n<<<<<<< HEAD\nmine\n======\ntheirs\n>>>>>>> feature\nz\n';
    let s = EditorState.create({ doc, extensions: mergeConflictField });
    expect(mergeConflictsOf(s)).toHaveLength(0);
    s = s.update({ changes: { from: doc.indexOf('======') + 6, insert: '=' } }).state;
    expect(mergeConflictsOf(s)).toHaveLength(1);
    // 退格删掉分隔线的一个 `=` 再补回(撤销同理)
    const sep = s.doc.toString().indexOf('=======');
    s = s.update({ changes: { from: sep + 6, to: sep + 7 } }).state;
    expect(mergeConflictsOf(s)).toHaveLength(0);
    s = s.update({ changes: { from: sep + 6, insert: '=' } }).state;
    expect(mergeConflictsOf(s)).toHaveLength(1);
    const nested = 'a\n<<<<<<< a\nx\n<<<<<<< b\ny\n=======\nt\n>>>>>>> c\n';
    let n = EditorState.create({ doc: nested, extensions: mergeConflictField });
    const before = scanDocConflicts(n.doc).length;
    const at = nested.indexOf('<<<<<<< b');
    n = n.update({ changes: { from: at, to: at + 1 } }).state;
    expect(mergeConflictsOf(n)).toEqual(scanDocConflicts(n.doc));
    expect(mergeConflictsOf(n).length).toBeGreaterThan(before);
  });

  it('有冲突的文档:只改普通行(含冲突内容行、回车拆行)→ 平移位置,不整篇重扫;结果与重扫一致', () => {
    const s0 = EditorState.create({ doc: `${CONFLICT}\n${CONFLICT}`, extensions: mergeConflictField });
    const mine = s0.doc.toString().indexOf('mine');
    const s1 = s0.update({ changes: { from: mine, insert: 'new\nlines ' } }).state;
    expect(mergeConflictsOf(s1)).toEqual(scanDocConflicts(s1.doc));
    expect(s1.doc.sliceString(mergeConflictsOf(s1)[0]!.current.contentFrom, mergeConflictsOf(s1)[0]!.current.contentTo)).toBe('new\nlines mine\n');
  });

  it('随机编辑序列(大多是普通输入,偶尔动到 / 凑出标记):增量结果始终等于整篇重扫', () => {
    const plain = ['code', 'x', ' ', '\n', '', '=', '<', '>', '|', '======'];
    const markers = ['<<<<<<< a\n', '=======\n', '>>>>>>> b\n', '||||||| base\n', `${CONFLICT}\n`];
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    let state = EditorState.create({ doc: Array.from({ length: 20 }, () => `${CONFLICT}\n${DIFF3}`).join('\n'), extensions: mergeConflictField });
    let incremental = 0;
    for (let i = 0; i < 3000; i++) {
      const len = state.doc.length;
      const from = rnd(len + 1);
      const to = Math.min(len, from + (rnd(4) === 0 ? rnd(8) : 0));
      const insert = rnd(20) === 0 ? markers[rnd(markers.length)]! : plain[rnd(plain.length)]!;
      const prev = mergeConflictsOf(state);
      const tr = state.update({ changes: { from, to, insert } });
      if (prev.length > 0 && onlyPlainLinesChanged(tr)) incremental++;
      state = tr.state;
      expect(mergeConflictsOf(state), `step ${i}`).toEqual(scanDocConflicts(state.doc));
    }
    // 确实走到了增量路径(不是一直整篇重扫)
    expect(incremental).toBeGreaterThan(1000);
  });

  it('解决最后一个冲突 → 空', () => {
    const s0 = EditorState.create({ doc: CONFLICT, extensions: mergeConflictField });
    const c = mergeConflictsOf(s0)[0]!;
    const s1 = s0.update({ changes: conflictResolution(s0.doc, c, 'current') }).state;
    expect(mergeConflictsOf(s1)).toEqual([]);
  });
});

describe('光标所在冲突与跳转(VSCode commandHandler)', () => {
  const TWO = `${CONFLICT}\n${CONFLICT}`;
  const at = (s: string, pos: number) =>
    EditorState.create({ doc: s, selection: EditorSelection.cursor(pos), extensions: mergeConflictField });

  it('光标在冲突内(含两端)→ 该冲突;在外 → null', () => {
    const s = at(CONFLICT, CONFLICT.indexOf('mine'));
    expect(conflictAtCursor(s)?.from).toBe(2);
    expect(conflictAtCursor(at(CONFLICT, 0))).toBeNull();
  });

  it('下一个 / 上一个:越过当前所在冲突;到头循环', () => {
    const [c1, c2] = scanDocConflicts(doc(TWO));
    expect(conflictForNavigation(at(TWO, 0), true)).toEqual(c1);
    expect(conflictForNavigation(at(TWO, c1!.from + 3), true)).toEqual(c2);
    expect(conflictForNavigation(at(TWO, c2!.from + 3), true)).toEqual(c1);
    expect(conflictForNavigation(at(TWO, c2!.from + 3), false)).toEqual(c1);
    expect(conflictForNavigation(at(TWO, 0), false)).toEqual(c2);
  });

  it('只有一个且光标在其中 → stay;没有冲突 → null', () => {
    expect(conflictForNavigation(at(CONFLICT, 5), true)).toBe('stay');
    expect(conflictForNavigation(at('x', 0), true)).toBeNull();
  });
});
