import { describe, expect, it } from 'vitest';
import { filterQuickOpenFiles, QUICK_OPEN_MAX_RESULTS } from '../../plugins/quick-open/quick-open-filter';
import type { QuickOpenFile } from '../../plugins/quick-open/store';
import { MAX_QUERY_PIECES, prepareQuery } from '../../lib/fuzzy-scorer';
import { normalizeSearchQuery } from '../../lib/search-query';

function file(relPath: string): QuickOpenFile {
  return {
    absPath: `/proj/${relPath}`,
    relPath,
    relPathLower: relPath.toLowerCase(),
    name: relPath.slice(relPath.lastIndexOf('/') + 1),
  };
}

// 截图审计里的真实路径(Continuo 仓库)
const FILES = [
  'src/__tests__/editor-tab-git/editor-tab-git.spec.tsx',
  'src/__tests__/code-editor/code-editor-theme.spec.tsx',
  'src/panels/Editor/CodeEditorPane.tsx',
  'src/panels/Editor/CodeEditor.tsx',
  'src/panels/Editor/code-editor-utils.ts',
  'src/stores/workspace.store.ts',
  'src/plugins/quick-open/store.ts',
  'src/plugins/quick-open/QuickOpenModal.tsx',
  'src/plugins/command-palette/store.ts',
  'src/__tests__/quick-open-modal/quick-open-modal.spec.tsx',
  'src/panels/Terminal/useTerminal.ts',
  'src/panels/Terminal/use-terminal-theme.ts',
  'src/__tests__/terminal/useTerminal.spec.ts',
  'src/panels/Explorer/index.ts',
  'src/index.ts',
  'electron/main/index.ts',
  'README.md',
].map(file);

const rel = (query: string, recentCount = 0, items: readonly QuickOpenFile[] = FILES) =>
  filterQuickOpenFiles(items, recentCount, query).files.map((f) => f.relPath);

describe('Quick Open 打分:文件名优先(VSCode scoreItemFuzzy)', () => {
  it('输入完整文件名 → 该文件排第一', () => {
    expect(rel('CodeEditor.tsx')[0]).toBe('src/panels/Editor/CodeEditor.tsx');
    expect(rel('useTerminal.ts')[0]).toBe('src/panels/Terminal/useTerminal.ts');
    expect(rel('QuickOpenModal')[0]).toBe('src/plugins/quick-open/QuickOpenModal.tsx');
  });

  it('不分大小写的文件名片段 → 文件名前缀命中在前,同前缀时短文件名在前', () => {
    const r = rel('codeeditor');
    expect(r.slice(0, 2)).toEqual(['src/panels/Editor/CodeEditor.tsx', 'src/panels/Editor/CodeEditorPane.tsx']);
  });

  it('多个同名文件 → 路径更短的在前', () => {
    expect(rel('index.ts').slice(0, 3)).toEqual(['src/index.ts', 'electron/main/index.ts', 'src/panels/Explorer/index.ts']);
    expect(rel('store.ts').slice(0, 3)).toEqual([
      'src/plugins/quick-open/store.ts',
      'src/plugins/command-palette/store.ts',
      'src/stores/workspace.store.ts',
    ]);
  });

  it('查询含 / → 按「目录 / 文件名」打分', () => {
    expect(rel('quick-open/store')[0]).toBe('src/plugins/quick-open/store.ts');
  });

  it('不是子序列 → 不命中', () => {
    expect(rel('zzzz')).toEqual([]);
  });
});

describe('Quick Open 打分:空格拆段(VSCode prepareQuery values)', () => {
  it('每段都要命中,段序无关', () => {
    expect(rel('quick open')).toContain('src/plugins/quick-open/QuickOpenModal.tsx');
    expect(rel('open quick')).toContain('src/plugins/quick-open/QuickOpenModal.tsx');
    expect(rel('quick open')[0]).toBe('src/plugins/quick-open/QuickOpenModal.tsx');
  });

  it('目录段 + 文件名段', () => {
    expect(rel('Editor CodeEditor')[0]).toBe('src/panels/Editor/CodeEditor.tsx');
  });

  it('任一段不命中 → 不显示', () => {
    expect(rel('quick zzzz')).toEqual([]);
  });

  it('多余空格不影响', () => {
    expect(rel('quick   open')[0]).toBe('src/plugins/quick-open/QuickOpenModal.tsx');
  });

  // 每个候选要对每段打分:粘贴一大段多词文字(1024 字内 512 段)在 2 万个文件上卡 3–4 秒(输入框长度上限挡不住)
  it('重复的段只算一次、段数封顶,命中集合不变', () => {
    expect(prepareQuery('a '.repeat(512)).values).toHaveLength(1);
    expect(prepareQuery('src module components file name '.repeat(40)).values?.map((v) => v.normalized)).toEqual([
      'src',
      'module',
      'components',
      'file',
      'name',
    ]);
    const many = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
    expect(prepareQuery(many).values).toHaveLength(MAX_QUERY_PIECES);
    expect(rel('quick quick open open')).toEqual(rel('quick open'));
    // 去重后只剩一段:按这一段打分(此前用去空格的整串 `foofoo`,不再命中)
    for (const q of ['CodeEditor CodeEditor', 'codeeditor CodeEditor', '"CodeEditor" "CodeEditor"']) {
      expect(rel(q), q).toContain('src/panels/Editor/CodeEditor.tsx');
    }
  });
});

describe('Quick Open 打分:最近打开与命中区段', () => {
  it('同分时最近打开的在前', () => {
    const a = file('a/store.ts');
    const b = file('b/store.ts');
    expect(rel('store.ts', 0, [a, b])).toEqual(['a/store.ts', 'b/store.ts']);
    // b 是最近打开(orderByRecent 已排到前面,recentCount=1)
    expect(rel('store.ts', 1, [b, a])).toEqual(['b/store.ts', 'a/store.ts']);
  });

  it('最近打开不压过明显更好的匹配', () => {
    const recent = file('src/panels/Editor/CodeEditorPane.tsx');
    const exact = file('src/panels/Editor/CodeEditor.tsx');
    expect(rel('CodeEditor.tsx', 1, [recent, exact])[0]).toBe('src/panels/Editor/CodeEditor.tsx');
  });

  it('命中区段:文件名命中只落在文件名;多段时目录与文件名各自有区段', () => {
    const f = file('src/panels/Editor/CodeEditor.tsx');
    const one = filterQuickOpenFiles([f], 0, 'CodeEditor').scores.get(f)!;
    expect(one.labelMatch).toEqual([{ start: 0, end: 10 }]);
    expect(one.descriptionMatch).toBeUndefined();
    const two = filterQuickOpenFiles([f], 0, 'panels CodeEditor').scores.get(f)!;
    expect(two.labelMatch).toEqual([{ start: 0, end: 10 }]);
    expect(two.descriptionMatch).toEqual([{ start: 4, end: 10 }]);
  });

  it('有查询时最多列出 QUICK_OPEN_MAX_RESULTS(512,VSCode MAX_RESULTS)个分数最高的结果', () => {
    const many = Array.from({ length: 2000 }, (_, i) => file(`d${i}/note-${i}.md`));
    many.push(file('z/note.md'));
    const r = rel('note', 0, many);
    expect(r).toHaveLength(QUICK_OPEN_MAX_RESULTS);
    expect(r[0]).toBe('z/note.md'); // 最短的文件名在前,即便排在候选末尾
  });

  it('空查询 → 原样返回', () => {
    expect(filterQuickOpenFiles(FILES, 0, '').files).toBe(FILES);
  });
});

// 'İ'.toLowerCase() 是两个码元(i + U+0307):整串小写后按原串下标切文件名会错位(目录名含 İ 时其下文件按完整名搜不到)。
// 小写化按码元一一对应(VSCode scoreFuzzy 对文件名单独 toLowerCase;这里目录 + 文件名也保持下标对齐),命中区段按原串下标。
// 磁盘上 NFD 的文件名:relPath / name 已归一成 NFC,absPath 保持磁盘原样(打开用)。查询经 normalizeSearchQuery 也是 NFC ——
// 全路径一致的比较须拿 NFC 的路径比,否则粘贴这个文件的绝对路径一个也搜不到(VSCode macOS 上路径经 normalizeNFC)。
describe('Quick Open 打分:磁盘名是 NFD 的文件,粘贴其绝对路径能命中', () => {
  it.each(['NFC', 'NFD'] as const)('查询是 %s 写法', (form) => {
    const nfc = '회의록.md';
    const f: QuickOpenFile = {
      absPath: `/proj/${nfc.normalize('NFD')}`,
      relPath: nfc,
      relPathLower: nfc,
      name: nfc,
    };
    const r = filterQuickOpenFiles([f], 0, normalizeSearchQuery(`/proj/${nfc}`.normalize(form)));
    expect(r.files).toEqual([f]);
    expect(f.absPath).toBe(`/proj/${nfc.normalize('NFD')}`);
  });
});

describe('Quick Open 打分:小写化改变长度的字符(İ)不让文件名 / 路径错位', () => {
  it('目录名含 İ:按完整文件名能搜到,文件名命中区段落在文件名上', () => {
    const f = file('İdir/zeta.ts');
    const r = filterQuickOpenFiles([f], 0, 'zeta.ts');
    expect(r.files).toEqual([f]);
    expect(r.scores.get(f)!.labelMatch).toEqual([{ start: 0, end: 7 }]);
  });

  it('按「目录 / 文件名」与按目录段搜:命中区段按原串下标(含 İ 本身)', () => {
    const f = file('aİb/İdir/zeta.ts');
    const path = filterQuickOpenFiles([f], 0, 'idir/zeta').scores.get(f)!;
    expect(path.descriptionMatch).toEqual([{ start: 4, end: 9 }]); // 查询里的 `/` 命中目录与文件名之间的分隔符(VSCode 同,区段到目录末尾)
    expect(path.labelMatch).toEqual([{ start: 0, end: 4 }]);
    const pieces = filterQuickOpenFiles([f], 0, 'İdir zeta').scores.get(f)!;
    expect(pieces.descriptionMatch).toEqual([{ start: 4, end: 8 }]);
    expect(pieces.labelMatch).toEqual([{ start: 0, end: 4 }]);
  });

  it('文件名自身含 İ / ß / ẞ / ﬁ:命中区段按原串下标', () => {
    const f = file('STRAẞE/İﬁle-ß.ts');
    const s = filterQuickOpenFiles([f], 0, 'ﬁle-ß').scores.get(f)!;
    expect(s.labelMatch).toEqual([{ start: 1, end: 6 }]);
    const d = filterQuickOpenFiles([f], 0, 'straße/iﬁ').scores.get(f)!;
    expect(d.descriptionMatch).toEqual([{ start: 0, end: 7 }]);
    expect(d.labelMatch).toEqual([{ start: 0, end: 2 }]);
  });
});

// 第 100 轮:非 Linux 上粘贴的绝对路径大小写与磁盘不同也算全路径一致(VSCode fuzzyScorer:isLinux ? 相等 : equalsIgnoreCase)
describe('Quick Open 打分:绝对路径大小写不同', () => {
  it.skipIf(process.platform === 'linux')('mac / Windows:/Proj/SRC/App.ts 命中 /proj/src/app.ts', () => {
    const f: QuickOpenFile = { absPath: '/proj/src/app.ts', relPath: 'src/app.ts', relPathLower: 'src/app.ts', name: 'app.ts' };
    const other: QuickOpenFile = { absPath: '/proj/src/zzz.ts', relPath: 'src/zzz.ts', relPathLower: 'src/zzz.ts', name: 'zzz.ts' };
    expect(filterQuickOpenFiles([other, f], 0, normalizeSearchQuery('/Proj/SRC/App.ts')).files).toEqual([f]);
  });
});
