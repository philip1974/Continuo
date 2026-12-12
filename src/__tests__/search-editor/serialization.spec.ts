// BDD: search-editor / 1 文件格式:`.code-search` 头部与结果的读写与 VSCode 逐字一致(样例取自 VSCode 仓库)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compareSearchPaths } from '../../../electron/shared/compare-file-names';
import {
  defaultSearchConfig,
  extractSearchQueryFromLines,
  FILE_LINE_REGEX,
  parseResultLine,
  parseSerializedSearchEditor,
  SearchEditorQueryEscapeError,
  searchEditorFileLabel,
  serializeSearchConfiguration,
  serializeSearchEditor,
  serializeSearchResultForEditor,
  type SearchEditorConfig,
  type SearchEditorFileResult,
} from '@/panels/SearchEditor/search-editor-serialization';
import { buildSearchRegExp } from '../../../electron/shared/workspace-search';
import { compareSearchFiles } from '@/panels/Search/open-editor-search';

// VSCode 仓库 .vscode/searches/ts36031.code-search(VSCode 保存的真实文件,含上下文行、间断空行、末尾上下文)
const SAMPLE = readFileSync(path.join(__dirname, 'fixtures/vscode-ts36031.code-search'), 'utf8').replace(/\r\n/g, '\n');

const EN = {
  results: (n: number) => (n === 1 ? '1 result' : `${String(n)} results`),
  files: (n: number) => (n === 1 ? '1 file' : `${String(n)} files`),
  noResults: 'No Results',
  limitHit: 'The result set only contains a subset of all matches. Be more specific in your search to narrow down the results.',
};

/** 从结果文本还原出每个文件的命中与行(命中按查询在命中行上重算),供重新序列化。 */
function filesFromText(text: string, config: SearchEditorConfig): SearchEditorFileResult[] {
  const regex = buildSearchRegExp({
    pattern: config.query,
    isRegex: config.isRegexp,
    matchCase: config.isCaseSensitive,
    wholeWord: config.matchWholeWord,
  });
  const files: { label: string; relPath: string; matches: { line: number; column: number }[]; lines: Map<number, string> }[] = [];
  for (const line of text.split('\n')) {
    const f = FILE_LINE_REGEX.exec(line);
    if (f) {
      files.push({ label: f[1]!, relPath: f[1]!, matches: [], lines: new Map() });
      continue;
    }
    const r = parseResultLine(line);
    const cur = files[files.length - 1];
    if (!r || !cur) continue;
    const body = line.slice(r.textStart);
    cur.lines.set(r.line, body);
    if (!r.isMatch) continue;
    regex.lastIndex = 0;
    for (let m = regex.exec(body); m !== null; m = regex.exec(body)) cur.matches.push({ line: r.line, column: m.index + 1 });
  }
  return files;
}

describe('头部', () => {
  it('读 VSCode 样例:查询反转义、Flags、ContextLines;结果 = 第一个空行之后', () => {
    const { config, text } = parseSerializedSearchEditor(SAMPLE);
    expect(config).toEqual({
      ...defaultSearchConfig(),
      query: '\\w+\\?\\.\\w+![(.[]',
      isRegexp: true,
      contextLines: 2,
    });
    expect(text.startsWith('8 results - 4 files\n\nsrc/vs/base/browser/ui/tree/asyncDataTree.ts:\n')).toBe(true);
  });

  it('写出:转义 \\ 与换行;Flags 顺序 CaseSensitive WordMatch RegExp OpenEditors IgnoreExcludeSettings;空项不写', () => {
    expect(serializeSearchConfiguration({ query: 'a\\b\nc' })).toBe('# Query: a\\\\b\\nc\n');
    expect(
      serializeSearchConfiguration({
        query: 'x',
        isCaseSensitive: true,
        matchWholeWord: true,
        isRegexp: true,
        onlyOpenEditors: true,
        useExcludeSettingsAndIgnoreFiles: false,
        filesToInclude: 'src',
        filesToExclude: '*.md',
        contextLines: 3,
      }),
    ).toBe(
      [
        '# Query: x',
        '# Flags: CaseSensitive WordMatch RegExp OpenEditors IgnoreExcludeSettings',
        '# Including: src',
        '# Excluding: *.md',
        '# ContextLines: 3',
        '',
      ].join('\n'),
    );
    // 只有 OpenEditors:VSCode 不写 Flags 行
    expect(serializeSearchConfiguration({ query: 'x', onlyOpenEditors: true })).toBe('# Query: x\n');
  });

  it('读写往返:各项选项还原,showIncludesExcludes 由包含 / 排除 / 关闭排除设置推出', () => {
    const config: SearchEditorConfig = {
      ...defaultSearchConfig(),
      query: 'é\\\n',
      isCaseSensitive: true,
      useExcludeSettingsAndIgnoreFiles: false,
      filesToExclude: 'dist',
      contextLines: 1,
    };
    const back = parseSerializedSearchEditor(serializeSearchEditor(config, '')).config;
    expect(back).toEqual({ ...config, showIncludesExcludes: true });
    expect(extractSearchQueryFromLines(['# Query: a', 'junk', '# Unknown: v']).showIncludesExcludes).toBe(false);
  });

  it('查询里未转义的反斜杠 → 报错(VSCode 同)', () => {
    expect(() => extractSearchQueryFromLines(['# Query: a\\b'])).toThrow(SearchEditorQueryEscapeError);
  });
});

describe('结果', () => {
  it('VSCode 样例读入后再写出逐字相同(行号对齐、上下文合并、间断空行、末尾上下文、摘要)', () => {
    const { config, text } = parseSerializedSearchEditor(SAMPLE);
    const out = serializeSearchEditor(config, serializeSearchResultForEditor(filesFromText(text, config), EN, false));
    expect(out).toBe(SAMPLE);
  });

  it('行号按最后一个命中的位数对齐;同一行多个命中只写一次;不相邻空一行;末尾上下文不补齐', () => {
    const file: SearchEditorFileResult = {
      label: 'a.ts',
      relPath: 'a.ts',
      matches: [
        { line: 9, column: 1 },
        { line: 9, column: 5 },
        { line: 99, column: 2 },
      ],
      lines: new Map([
        [8, 'ctx8'],
        [9, 'hit9 hit'],
        [10, 'ctx10'],
        [98, 'ctx98'],
        [99, 'hit99'],
        [100, 'ctx100'],
      ]),
    };
    expect(serializeSearchResultForEditor([file], EN, false)).toBe(
      [
        '3 results - 1 file',
        '',
        'a.ts:',
        '   8  ctx8',
        '   9: hit9 hit',
        '  10  ctx10',
        '',
        '  98  ctx98',
        '  99: hit99',
        '  100  ctx100',
        '',
      ].join('\n'),
    );
  });

  it('无命中 → No Results;结果被截断 → 另起一行提示;单数措辞', () => {
    expect(serializeSearchResultForEditor([], EN, false)).toBe('No Results\n');
    const one: SearchEditorFileResult = { label: 'x', relPath: 'x', matches: [{ line: 1, column: 1 }], lines: new Map([[1, 'a']]) };
    expect(serializeSearchResultForEditor([one], EN, true)).toBe(`1 result - 1 file\n${EN.limitHit}\n\nx:\n  1: a\n`);
  });

  it('文件按 VSCode comparePaths 排序:同一目录下的文件先于子目录,数字按数值', () => {
    const labels = ['src/b/x.ts', 'src/a.ts', 'z.ts', 'src/file10.ts', 'src/file2.ts', 'A.ts'];
    expect([...labels].sort(compareSearchPaths)).toEqual(['A.ts', 'z.ts', 'src/a.ts', 'src/file2.ts', 'src/file10.ts', 'src/b/x.ts']);
    const files = labels.map((label) => ({ label, relPath: label, matches: [{ line: 1, column: 1 }], lines: new Map([[1, 'q']]) }));
    const order = serializeSearchResultForEditor(files, EN, false)
      .split('\n')
      .filter((l) => FILE_LINE_REGEX.test(l));
    expect(order).toEqual(['A.ts:', 'z.ts:', 'src/a.ts:', 'src/file2.ts:', 'src/file10.ts:', 'src/b/x.ts:']);
  });

  it('工作区根外的已打开编辑器排在工作区结果之后(VSCode folderMatches() 的「其他文件」在后);标签:根外 = 绝对路径,无标题 = /Untitled-N', () => {
    const file = (path: string, relPath: string, outsideRoot?: true) => ({
      label: searchEditorFileLabel({ path, relPath, ...(outsideRoot ? { outsideRoot } : {}) }),
      relPath,
      ...(outsideRoot ? { outsideRoot } : {}),
      matches: [{ line: 1, column: 1 }],
      lines: new Map([[1, 'q']]),
    });
    const order = serializeSearchResultForEditor(
      [file('/a/o.txt', '/a/o.txt', true), file('untitled:Untitled-2', 'untitled:Untitled-2', true), file('/w/src/a.ts', 'src/a.ts')],
      EN,
      false,
    )
      .split('\n')
      .filter((l) => FILE_LINE_REGEX.test(l));
    expect(order).toEqual(['src/a.ts:', '/Untitled-2:', '/a/o.txt:']);
    expect(searchEditorFileLabel({ path: '/w/src/a.ts', relPath: 'src/a.ts' })).toBe('src/a.ts');
    expect(searchEditorFileLabel({ path: '/a/o.txt', relPath: '/a/o.txt', outsideRoot: true })).toBe('/a/o.txt');
    expect(searchEditorFileLabel({ path: 'untitled:Untitled-2', relPath: 'untitled:Untitled-2', outsideRoot: true })).toBe('/Untitled-2');
  });

  // 第 349 轮 A1a:按标签排序时,Windows 根外标签 `C:\a\z.txt` 被 `/` 分段的比较当成一个文件名、`/Untitled-1` 却是两段,
  // 次序与搜索视图(按 `/` 分隔的 relPath)不一致。VSCode 搜索视图与搜索编辑器共用 searchMatchComparer → 同序
  it('Windows 根外路径与无标题:文件次序与搜索视图相同(按 relPath 排序,标签照写 `\\` 分隔的绝对路径)', () => {
    const outside = (path: string) => {
      const relPath = path.startsWith('untitled:') ? path : path.replace(/\\/g, '/');
      return { path, relPath, outsideRoot: true as const };
    };
    const inputs = ['C:\\out\\z.txt', 'untitled:Untitled-1', 'C:\\a-b\\c.txt', 'C:\\a\\z.txt'].map(outside);
    const viewOrder = inputs
      .map((f) => ({ ...f, matches: [], resultCount: 1 }) as unknown as Parameters<typeof compareSearchFiles>[0])
      .sort(compareSearchFiles)
      .map((f) => f.path);
    expect(viewOrder).toEqual(['untitled:Untitled-1', 'C:\\a\\z.txt', 'C:\\a-b\\c.txt', 'C:\\out\\z.txt']);
    const files = inputs.map((f) => ({
      label: searchEditorFileLabel(f),
      relPath: f.relPath,
      outsideRoot: true as const,
      matches: [{ line: 1, column: 1 }],
      lines: new Map([[1, 'q']]),
    }));
    const order = serializeSearchResultForEditor(files, EN, false)
      .split('\n')
      .filter((l) => FILE_LINE_REGEX.test(l));
    expect(order).toEqual(['/Untitled-1:', 'C:\\a\\z.txt:', 'C:\\a-b\\c.txt:', 'C:\\out\\z.txt:']);
  });
});
