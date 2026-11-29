// @vitest-environment jsdom
// Diff / Patch 文件的语法高亮(对齐 VSCode 内置 diff 语言 extensions/diff;BDD: README.md)。
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { highlightingFor, language } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { CodeEditor, languageDescriptionFor } from '../../panels/Editor/CodeEditor';
import { tokenizeDiffLine, type DiffToken } from '../../panels/Editor/codemirror-diff-language';
import { diffTags } from '../../panels/Editor/codemirror-diff-tags';
import { codeEditorTheme } from '../../panels/Editor/code-editor-theme';
import { ThemeContext } from '../../theme/ThemeProvider';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

/** 整行只有一个 token 时的 scope(行内分段时取第一段)。 */
const scopeOf = (line: string): DiffToken | null => tokenizeDiffLine(line)[0]![1];

const PATCH = [
  'From 1234567 Mon Sep 17 00:00:00 2001',
  'From: A <a@example.com>',
  'Subject: [PATCH] fix',
  '---',
  'diff --git a/src/x.ts b/src/x.ts',
  'index 1234567..89abcde 100644',
  '--- a/src/x.ts',
  '+++ b/src/x.ts',
  '@@ -1,2 +1,2 @@ function f() {',
  ' context',
  '-old line',
  '+new line',
  '',
].join('\n');

describe('Diff 语言(VSCode extensions/diff:.diff / .patch / .rej)', () => {
  it.each(['change.diff', 'fix.patch', 'a.rej', 'FIX.PATCH', '/w/0001-x.patch'])('%s → diff(本仓移植的语法)', async (file) => {
    const desc = languageDescriptionFor(file);
    expect(desc?.name).toBe('diff');
    const support = await desc!.load();
    // 不是语言表里只看行首字符的旧式 diff 模式
    const state = EditorState.create({ doc: '--- a/x\n', extensions: [support] });
    expect(state.facet(language)?.name).toBe('diff');
    expect(scopeOf('--- a/x')).toBe('header');
  });

  it('文件头(meta.diff.header):diff --git / diff 命令行 / --- a/x / +++ b/x / *** a/x;不再被当成删除 / 新增', () => {
    for (const line of ['diff --git a/x b/x', 'diff -u a/x b/x', '--- a/x\t2026-01-01', '+++ b/x', '*** a/x']) {
      expect(scopeOf(line), line).toBe('header');
    }
    // `==== a#1 - b ====`(Perforce):两段都是文件头
    expect(tokenizeDiffLine('==== //d/a#1 - /l/a ====').map(([, s]) => s)).toEqual(['header', 'header']);
  });

  it('新增 / 删除 / 改动 / 注释行', () => {
    expect(scopeOf('+new')).toBe('inserted');
    expect(scopeOf('> new')).toBe('inserted');
    expect(scopeOf('+++')).toBe('inserted'); // 没有路径的 +++ 不是文件头
    expect(scopeOf('-old')).toBe('deleted');
    expect(scopeOf('< old')).toBe('deleted');
    expect(scopeOf('! changed')).toBe('changed');
    expect(scopeOf('# comment')).toBe('comment');
  });

  it('@@ 区间 / index / 分隔线 / Only in 有 scope 但 VSCode 默认主题不着色;邮件头与上下文行无 scope', () => {
    expect(tokenizeDiffLine('@@ -1,2 +1,2 @@ function f() {')).toEqual([
      ['@@ -1,2 +1,2 @@', 'range'],
      [' function f() {', null],
    ]);
    expect(scopeOf('12,14c12,14')).toBe('range');
    expect(scopeOf('--- 1,4 ----')).toBe('range');
    expect(scopeOf('index 1234567..89abcde 100644')).toBe('index');
    expect(scopeOf('---')).toBe('separator');
    expect(scopeOf('Only in a: b')).toBe('onlyIn');
    for (const line of ['From: A <a@example.com>', 'Subject: [PATCH] fix', ' context']) expect(scopeOf(line), line).toBeNull();
  });

  it.each(['dark', 'light', 'hcDark', 'hcLight'] as const)(
    '%s:渲染出的文件头 span 带文件头高亮类(不是删除 / 新增类),- / + 行分别带删除 / 新增类,@@ 与邮件头不着色',
    async (resolved) => {
      const utils = render(
        <ThemeContext.Provider value={{ mode: resolved, resolved, setMode: () => {} }}>
          <CodeEditor tabId={`/${resolved}.patch`} value={PATCH} fileName="x.patch" />
        </ThemeContext.Provider>,
      );
      await act(async () => {});
      const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
      await waitFor(() => expect(view.state.facet(language)?.name).toBe('diff'));
      const lineEl = (text: string): HTMLElement =>
        [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].find((e) => e.textContent === text)!;
      const classesIn = (text: string): string[] =>
        [...lineEl(text).querySelectorAll('span')].flatMap((s) => [...s.classList]);
      const header = highlightingFor(view.state, [diffTags.header])!;
      const inserted = highlightingFor(view.state, [tags.inserted])!;
      const deleted = highlightingFor(view.state, [tags.deleted])!;
      expect(header).toBeTruthy();
      expect(new Set([header, inserted, deleted]).size).toBe(3);
      await waitFor(() => expect(classesIn('--- a/src/x.ts')).toContain(header));
      for (const text of ['diff --git a/src/x.ts b/src/x.ts', '--- a/src/x.ts', '+++ b/src/x.ts']) {
        expect(classesIn(text), text).toContain(header);
        expect(classesIn(text), text).not.toContain(deleted);
        expect(classesIn(text), text).not.toContain(inserted);
      }
      expect(classesIn('-old line')).toContain(deleted);
      expect(classesIn('+new line')).toContain(inserted);
      for (const text of ['@@ -1,2 +1,2 @@ function f() {', 'Subject: [PATCH] fix', 'index 1234567..89abcde 100644']) {
        // 行内别的装饰(括号配色等)不管,只看没有 diff 的三种着色
        for (const cls of [header, inserted, deleted]) expect(classesIn(text), text).not.toContain(cls);
      }
    },
  );

  describe('超长行:分词时间随行长线性(不回溯成平方),达到 20000 字符不分词(VSCode editor.maxTokenizationLineLength)', () => {
    const time = (line: string): number => {
      const t0 = performance.now();
      tokenizeDiffLine(line);
      return performance.now() - t0;
    };
    // 每种都是 20000 字符以内(仍要分词):` - ` 很多的上下文行、`@@` 后一长串空白、Perforce 头 / 文件头变体
    const pathological: Record<string, string> = {
      'context with many " - "': (' ' + 'a - b '.repeat(3330)).slice(0, 19_990),
      // 原 `^@@\s*.+?\s*@@` 在空白串上是三次方:1000 个空白约 0.5s、2 万个约一小时;这里只用 1500 个(修前约 2s),免得修前跑不完
      '@@ then whitespace': '@@ ' + ' '.repeat(1500) + 'x',
      '@@ x then whitespace': '@@x' + ' '.repeat(1500),      '==== with many " - "': '====' + ' x - y'.repeat(3300),
      'diff then spaces': 'diff a' + ' '.repeat(19_990),
      'Only in many ": "': 'Only in ' + 'a: '.repeat(6600),
      '--- with many " ----"': '--- ' + 'x ----y'.repeat(2850),
    };
    it.each(Object.entries(pathological))('%s(< 20000 字符,仍分词)分词 < 100ms', (_name, line) => {
      expect(line.length).toBeLessThan(20_000);
      time(line); // 预热(正则编译)
      expect(time(line)).toBeLessThan(100);
    });

    it('达到 20000 字符的行整行无 scope;19999 字符的行照常分词', () => {
      expect(tokenizeDiffLine('+' + 'x'.repeat(19_999))).toEqual([['+' + 'x'.repeat(19_999), null]]);
      expect(tokenizeDiffLine('+' + 'x'.repeat(19_998))).toEqual([['+' + 'x'.repeat(19_998), 'inserted']]);
    });

    it('改写后的规则与 VSCode 原规则逐行同结果(随机短行对照)', () => {
      // 原 diff.tmLanguage.json 规则(去掉 `$\n?`),作为对照
      const ORIGINAL: ReadonlyArray<readonly [DiffToken, string]> = [
        ['separator', '^(?:\\*{15}|={67}|-{3})$'],
        ['range', '^\\d+(?:,\\d+)*[adc]\\d+(?:,\\d+)*$'],
        ['range', '^@@\\s*.+?\\s*@@'],
        ['range', '^(?:-{3} .+ -{4}|\\*{3} .+ \\*{4})$'],
        ['header', '^diff --git a/.*$'],
        ['header', '^diff (?:-|\\S+\\s+\\S+).*$'],
        ['header', '^(?:-{3} .+|\\*{3} .+)$|^={4} .+(?= - )'],
        ['header', '^\\+{3} .+$| - .* ={4}$'],
        ['inserted', '^(?:>(?: .*)?|\\+.*)$'],
        ['changed', '^!.*$'],
        ['deleted', '^(?:<(?: .*)?|-.*)$'],
        ['comment', '^#.*$'],
        ['index', '^index [0-9a-f]{7,40}\\.\\.[0-9a-f]{7,40}.*$'],
        ['index', '^Index: .+$'],
        ['onlyIn', '^Only in .*: .*$'],
      ];
      const re = new RegExp(ORIGINAL.map(([, s]) => `(${s})`).join('|'), 'g');
      const oracle = (line: string): Array<[string, DiffToken | null]> => {
        const out: Array<[string, DiffToken | null]> = [];
        for (let pos = 0; pos < line.length; ) {
          re.lastIndex = pos;
          const m = re.exec(line);
          let end: number;
          let scope: DiffToken | null = null;
          if (!m) end = line.length;
          else if (m.index > pos) end = m.index;
          else {
            let i = 1;
            while (m[i] === undefined) i++;
            scope = ORIGINAL[i - 1]![0];
            end = Math.max(pos + 1, pos + m[0].length);
          }
          out.push([line.slice(pos, end), scope]);
          pos = end;
        }
        return out;
      };
      const pieces = ['@', '@@', ' ', '  ', '\t', '-', '---', '----', '=', '====', '+', '+++', '*', '***', 'a', '1', ',', 'c', ':', 'diff ', 'Only in ', 'index ', '#', '!', '<', '>', ' - '];
      let seed = 7;
      const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
      for (let k = 0; k < 20_000; k++) {
        let line = '';
        const n = 1 + rand(8);
        for (let j = 0; j < n; j++) line += pieces[rand(pieces.length)];
        expect(tokenizeDiffLine(line), JSON.stringify(line)).toEqual(oracle(line));
      }
    });
  });

  it('文件头颜色取 --md-syntax-diff-header(四套主题各有值)', () => {
    for (const resolved of ['dark', 'light', 'hcDark', 'hcLight'] as const) {
      const state = EditorState.create({ extensions: [codeEditorTheme(resolved)] });
      expect(highlightingFor(state, [diffTags.header]), resolved).toBeTruthy();
      expect(highlightingFor(state, [diffTags.header])).not.toBe(highlightingFor(state, [tags.meta]));
    }
  });
});
