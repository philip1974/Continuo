// 第八十一轮审计 B 组:含 Git 合并冲突标记的 Markdown 锁源码模式(Milkdown 把冲突块渲染成标题 + setext 下划线 + 嵌套引用,
// 在编辑模式里「解决冲突」会悄悄改坏结构)。识别规则照 VSCode extensions/merge-conflict/src/mergeConflictParser.ts。
import { describe, expect, it } from 'vitest';
import { hasMergeConflict, scanMergeConflicts } from '../../lib/merge-conflict-markers';
import { isMilkdownUnsafe, quickMilkdownUnsafe } from '../../panels/Editor/milkdown-roundtrip-safety';
import { createTab, getEffectiveMode, isTabMilkdownUnsafe, useEditorStore } from '../../stores/editor.store';

const conflict = '# Notes\n\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feature\n\nTail.\n';

describe('merge conflict marker detection (VSCode merge-conflict rules)', () => {
  it('finds a complete block: start / splitter / end lines', () => {
    expect(scanMergeConflicts(conflict)).toEqual([{ start: 2, commonAncestors: [], splitter: 4, end: 6 }]);
  });

  it('recognizes diff3 / zdiff3 common-ancestor sections', () => {
    const doc = '<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> feature\n';
    expect(scanMergeConflicts(doc)).toEqual([{ start: 0, commonAncestors: [2], splitter: 4, end: 6 }]);
  });

  it('handles CRLF, file start / end without trailing newline, BOM and text after markers', () => {
    expect(hasMergeConflict('<<<<<<< HEAD\r\na\r\n=======\r\nb\r\n>>>>>>> feature')).toBe(true);
    expect(hasMergeConflict('﻿<<<<<<< HEAD\na\n=======\nb\n>>>>>>> 1a2b3c4 (Fix: wording)')).toBe(true);
    expect(hasMergeConflict('<<<<<<< Updated upstream\na\n=======\nb\n>>>>>>> Stashed changes\n')).toBe(true);
    // 空的一侧、纯空白行都跳过;标记紧跟文字(无空格)按 VSCode 的 startsWith 同样识别
    expect(hasMergeConflict('<<<<<<<HEAD\n\n   \n=======\n>>>>>>>\n')).toBe(true);
  });

  it('requires a complete block (start, exact splitter line, end)', () => {
    expect(hasMergeConflict('<<<<<<< HEAD\na\n=======\nb\n')).toBe(false); // 没有结束
    expect(hasMergeConflict('<<<<<<< HEAD\na\n>>>>>>> feature\n')).toBe(false); // 没有分隔线
    expect(hasMergeConflict('<<<<<<< HEAD\na\n======= \nb\n>>>>>>> feature\n')).toBe(false); // 分隔线须整行恰为 7 个 =
    expect(hasMergeConflict('<<<<<<< HEAD\na\n==========\nb\n>>>>>>> feature\n')).toBe(false);
    expect(hasMergeConflict('  <<<<<<< HEAD\na\n=======\nb\n>>>>>>> feature\n')).toBe(false); // 须在行首
    expect(hasMergeConflict('>>>>>>> feature\n=======\n<<<<<<< HEAD\n')).toBe(false); // 顺序颠倒
  });

  it('gives up at a start marker inside an open block, keeping earlier complete blocks', () => {
    const first = '<<<<<<< a\n1\n=======\n2\n>>>>>>> b\n';
    const broken = '<<<<<<< c\n<<<<<<< d\n3\n=======\n4\n>>>>>>> e\n';
    expect(scanMergeConflicts(first + broken)).toEqual([{ start: 0, commonAncestors: [], splitter: 2, end: 4 }]);
    expect(hasMergeConflict(broken)).toBe(false);
  });

  it('does not flag ordinary documents: setext underlines, quotes, arrows', () => {
    expect(hasMergeConflict('Title\n=======\n\nText\n')).toBe(false);
    expect(hasMergeConflict('> > > > > > > deep quote\n\n<< shift >>\n')).toBe(false);
    expect(isMilkdownUnsafe('Title\n=======\n\nText\n')).toBe(false);
  });

  it('flags conflict markers shown inside fenced code too (VSCode does; errs toward Source)', () => {
    const doc = '```\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> feature\n```\n';
    expect(isMilkdownUnsafe(doc)).toBe(true);
  });

  it('locks the document via the quick pre-check, consistent with the full verdict', () => {
    expect(quickMilkdownUnsafe(conflict)).toBe(true);
    expect(isMilkdownUnsafe(conflict)).toBe(true);
  });

  it('agrees with a literal port of VSCode scanDocument on random line soup', () => {
    // 对照 = VSCode mergeConflictParser.scanDocument 的逐行规则原样移植(TextLine.text 不含换行;isEmptyOrWhitespace 跳过)
    const vscode = (doc: string): boolean => {
      const text = doc.charCodeAt(0) === 0xfeff ? doc.slice(1) : doc;
      if (!(text.includes('<<<<<<<') && text.includes('>>>>>>>'))) return false;
      let cur: { splitter: boolean } | null = null;
      let found = false;
      for (const line of text.split(/\r\n|\r|\n/)) {
        if (/^\s*$/.test(line)) continue;
        if (line.startsWith('<<<<<<<')) {
          if (cur !== null) break;
          cur = { splitter: false };
        } else if (cur && !cur.splitter && line.startsWith('|||||||')) {
          // 共同祖先
        } else if (cur && !cur.splitter && line === '=======') cur.splitter = true;
        else if (cur && line.startsWith('>>>>>>>')) {
          if (cur.splitter) found = true;
          cur = null;
        }
      }
      return found;
    };
    let seed = 81;
    const r = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
    // 不含其它不安全构造(无 `-` / `[` / 文首 `---`),结论只取决于冲突标记
    const LINE = ['<<<<<<< HEAD', '<<<<<<<', '<<<<<<<x', ' <<<<<<< HEAD', '<<<<<<', '=======', '======= ', ' =======', '========', '======', '|||||||', '||||||| base', '>>>>>>> feature', '>>>>>>>', '>>>>>>', ' >>>>>>> x', '> quote', 'text', '# h', '', ' ', '\t', '```', '~~~', '    code', 'Title'];
    let hits = 0;
    for (let round = 0; round < 3000; round += 1) {
      const lines: string[] = [];
      for (let k = 1 + Math.floor(r() * 14); k > 0; k -= 1) lines.push(pick(LINE));
      // 一半轮次插入近似完整的冲突骨架(各标记行随机换成变体),覆盖到命中 / 差一点的形态
      if (r() < 0.5) {
        const at = Math.floor(r() * (lines.length + 1));
        const near = (exact: string): string => (r() < 0.75 ? exact : pick(LINE));
        lines.splice(at, 0, near('<<<<<<< HEAD'), pick(LINE), near('======='), pick(LINE), near('>>>>>>> feature'));
      }
      const doc = (r() < 0.1 ? '﻿' : '') + lines.join(pick(['\n', '\r\n', '\r'])) + (r() < 0.5 ? '\n' : '');
      const expected = vscode(doc);
      if (expected) hits += 1;
      expect(hasMergeConflict(doc), JSON.stringify(doc)).toBe(expected);
      // 文首 U+FEFF 本身也锁源码(见 milkdown-roundtrip-safety.spec)
      expect(isMilkdownUnsafe(doc), JSON.stringify(doc)).toBe(expected || doc.charCodeAt(0) === 0xfeff);
      if (expected) expect(quickMilkdownUnsafe(doc)).toBe(true);
    }
    expect(hits).toBeGreaterThan(300);
  });
});

describe('editor store: conflicted Markdown stays in Source until resolved', () => {
  it('forces Source in Edit mode; resolving it in Source keeps Source (locked) until Edit is chosen', () => {
    const path = '/work/conflict.md';
    useEditorStore.setState({ tabs: [createTab(path, conflict)], activeTabId: path, mode: 'edit' });
    const tab = (): ReturnType<typeof createTab> => useEditorStore.getState().tabs[0]!;
    expect(getEffectiveMode(tab())).toBe('source');
    // 删掉开始标记:剩下的已不是完整冲突块(VSCode 也不再识别),按普通文档判定 —— 但用户正在源码里操作,不自动换成 Milkdown
    useEditorStore.getState().updateContent(path, '# Notes\n\nours\n=======\ntheirs\n>>>>>>> feature\n\nTail.\n');
    expect(isTabMilkdownUnsafe(tab())).toBe(false);
    expect(tab().unsafeSourceLock).toBe('conflict');
    expect(getEffectiveMode(tab())).toBe('source');
    useEditorStore.getState().updateContent(path, conflict);
    expect(getEffectiveMode(tab())).toBe('source');
    useEditorStore.getState().updateContent(path, '# Notes\n\nours\n\nTail.\n');
    expect(getEffectiveMode(tab())).toBe('source');
    // 用户主动选编辑 → 解锁
    useEditorStore.getState().unlockUnsafeSource(path);
    expect(getEffectiveMode(tab())).toBe('edit');
  });

  it('"switch anyway" survives an external write with the same reasons, and is dropped when it adds a new one', () => {
    const path = '/work/fm.md';
    useEditorStore.setState({ tabs: [createTab(path, '---\nid: a\n---\n# T\n')], activeTabId: path, mode: 'edit' });
    const tab = (): ReturnType<typeof createTab> => useEditorStore.getState().tabs[0]!;
    useEditorStore.getState().acceptUnsafeEdit(path);
    expect(getEffectiveMode(tab())).toBe('edit');
    useEditorStore.getState().reloadFromDisk(path, '---\nid: b\n---\n# T2\n');
    expect(getEffectiveMode(tab())).toBe('edit');
    useEditorStore.getState().reloadFromDisk(path, '---\nid: b\n---\n# T2 [[Wiki]]\n');
    expect(tab().unsafeEditAccepted).toBe(false);
    expect(getEffectiveMode(tab())).toBe('source');
  });

  it('a conflict is never exempted by "switch anyway"', () => {
    const path = '/work/conflict2.md';
    useEditorStore.setState({ tabs: [createTab(path, conflict)], activeTabId: path, mode: 'edit' });
    useEditorStore.getState().acceptUnsafeEdit(path);
    expect(getEffectiveMode(useEditorStore.getState().tabs[0]!)).toBe('source');
  });
});
