// BDD: workspace-search / 2 查询 → 正则;3 包含 / 排除的文件 glob 语义
import { describe, expect, it } from 'vitest';
import {
  SEARCH_SKIPPED_LARGE_REPORT_MAX,
  buildSearchRegExp,
  compileGlobList,
  compileSearchPathFilter,
  isSearchEvent,
  searchRegExpSource,
} from '../../../electron/shared/workspace-search';

const q = (pattern: string, o: Partial<{ isRegex: boolean; matchCase: boolean; wholeWord: boolean }> = {}) => ({
  pattern,
  isRegex: false,
  matchCase: false,
  wholeWord: false,
  ...o,
});
const hits = (re: RegExp, text: string) => [...text.matchAll(re)].map((m) => m[0]);

describe('查询 → 正则', () => {
  it('字面量转义元字符;默认不区分大小写', () => {
    expect(hits(buildSearchRegExp(q('a.b(')), 'a.b( axb( A.B(')).toEqual(['a.b(', 'A.B(']);
  });
  it('区分大小写', () => {
    expect(hits(buildSearchRegExp(q('Foo', { matchCase: true })), 'Foo foo FOO')).toEqual(['Foo']);
  });
  it('全词:首 / 尾是单词字符时加 \\b(VSCode createRegExp)', () => {
    expect(hits(buildSearchRegExp(q('foo', { wholeWord: true })), 'foo food _foo foo.')).toEqual(['foo', 'foo']);
    expect(searchRegExpSource(q('.foo', { wholeWord: true }))).toBe('\\.foo\\b');
    expect(searchRegExpSource(q('foo(', { wholeWord: true }))).toBe('\\bfoo\\(');
  });
  it('正则模式原样使用;非法正则构建时抛错', () => {
    expect(hits(buildSearchRegExp(q('ab+c', { isRegex: true })), 'ac abc abbbc')).toEqual(['abc', 'abbbc']);
    expect(() => buildSearchRegExp(q('a(', { isRegex: true }))).toThrow();
  });
});

describe('包含 / 排除的文件', () => {
  const m = (glob: string) => compileGlobList(glob)!;
  it('空输入 → 不过滤', () => {
    expect(compileGlobList('')).toBeNull();
    expect(compileGlobList(' , ')).toBeNull();
    expect(compileSearchPathFilter('', '')).toBeNull();
  });
  it('不以 ./ 开头 → 任意层级;匹配目录即含其下所有文件', () => {
    expect(m('src')('src/a.ts')).toBe(true);
    expect(m('src')('pkg/src/deep/a.ts')).toBe(true);
    expect(m('src')('srcx/a.ts')).toBe(false);
    expect(m('*.ts')('a.ts')).toBe(true);
    expect(m('*.ts')('x/y/a.ts')).toBe(true);
    expect(m('*.ts')('a.tsx')).toBe(false);
  });
  it('./ 开头 → 相对工作区根', () => {
    expect(m('./src')('src/a.ts')).toBe(true);
    expect(m('./src')('pkg/src/a.ts')).toBe(false);
    expect(m('./src/**/*.md')('src/a/b/c.md')).toBe(true);
    expect(m('./src/**/*.md')('src/c.md')).toBe(true);
  });
  it('* 不跨目录、** 跨目录、?、{a,b}、[...];逗号分隔多个;大小写不敏感;\\ 视作 /', () => {
    expect(m('./a/*.ts')('a/b/c.ts')).toBe(false);
    expect(m('./a/**')('a/b/c.ts')).toBe(true);
    expect(m('?.ts')('x.ts')).toBe(true);
    expect(m('?.ts')('xy.ts')).toBe(false);
    expect(m('*.{ts,md}')('a.md')).toBe(true);
    expect(m('*.{ts,md}')('a.js')).toBe(false);
    expect(m('[ab].ts')('b.ts')).toBe(true);
    expect(m('[!ab].ts')('b.ts')).toBe(false);
    expect(m('*.js, docs')('docs/x.md')).toBe(true);
    expect(m('*.js, docs')('a.JS')).toBe(true);
    expect(m('.\\src\\a.ts')('src/a.ts')).toBe(true);
    // 方括号里的逗号是字符类成员,不分隔(VSCode splitGlobAware):文件名含逗号时这样写
    expect(m('e[,]f.txt')('e,f.txt')).toBe(true);
    expect(m('[,]x, *.md')(',x')).toBe(true);
    expect(m('[,]x, *.md')('a.md')).toBe(true);
  });
  // VSCode queryBuilder.parseSearchPaths:非搜索路径的段以 `.` 开头 → 前补 `*`(".js" → "*.js")
  // VSCode glob.ts parseRegExp / ripgrep globset:只有独占一段的 `**` 跨目录,段内的同两个 `*`。此前 `s/**.ts` 命中 s/a/b.ts
  it('段内的 ** 不跨目录;独占一段(含花括号里)的 ** 照常跨', () => {
    expect(m('s/**.ts')('s/b.ts')).toBe(true);
    expect(m('s/**.ts')('s/a/b.ts')).toBe(false);
    expect(m('a**')('a/b/c')).toBe(true); // 匹配目录 a… 即含其下文件
    expect(m('./a**b')('a/x/b')).toBe(false);
    expect(m('./s/**/b.ts')('s/a/c/b.ts')).toBe(true);
    expect(m('./{**/x,y}.ts')('a/b/x.ts')).toBe(true);
  });

  it('以 . 开头的段是扩展名简写:.ts ≡ *.ts(任意层级);./ 与 ../ 不算', () => {
    expect(m('.ts')('a.ts')).toBe(true);
    expect(m('.ts')('x/y/a.ts')).toBe(true);
    expect(m('.ts')('a.tsx')).toBe(false);
    expect(m('.test.ts, .md')('src/a.test.ts')).toBe(true);
    expect(m('.test.ts, .md')('src/a.ts')).toBe(false);
    expect(m('.gitignore')('pkg/.gitignore')).toBe(true);
    expect(m('./src')('pkg/src/a.ts')).toBe(false);
  });
  // VSCode:绝对路径与 ../ 开头是搜索路径,按工作区解析;本项目只搜工作区根 → 根内的锚定在根下,根外的不匹配任何文件
  it('绝对路径 / ../ 开头:按工作区根解析(根内锚定,根外不匹配);未给根时不匹配', () => {
    const r = (glob: string, root = '/w/proj') => compileGlobList(glob, root)!;
    expect(r('/w/proj/src')('src/a.ts')).toBe(true);
    expect(r('/w/proj/src')('pkg/src/a.ts')).toBe(false);
    expect(r('/w/proj/src/**/*.md')('src/x/a.md')).toBe(true);
    expect(r('/W/Proj/src/')('src/a.ts')).toBe(true);
    expect(r('/w/proj')('anything/a.ts')).toBe(true);
    expect(r('../proj/src')('src/a.ts')).toBe(true);
    expect(r('/w/other/src')('src/a.ts')).toBe(false);
    expect(r('../other, *.md')('a.md')).toBe(true);
    expect(r('../other, *.md')('a.ts')).toBe(false);
    expect(r('C:\\repo\\src', 'C:\\repo')('src/a.ts')).toBe(true);
    expect(r('c:/repo/src/a.ts', 'C:\\repo')('src/a.ts')).toBe(true);
    expect(m('/w/proj/src')('src/a.ts')).toBe(false);
    // 根含小写后变长的字符(İ → i̇):按段比较,剩余部分不因长度错位被多切
    expect(r('./src', '/Users/x/İstanbul')('src/a.ts')).toBe(true);
    expect(r('/Users/x/İstanbul/src', '/Users/x/İstanbul')('src/a.ts')).toBe(true);
    expect(r('/users/x/i̇stanbul/src', '/Users/x/İstanbul')('src/a.ts')).toBe(true);
    expect(r('/Users/x/İstanbulX/src', '/Users/x/İstanbul')('src/a.ts')).toBe(false);
    // 排除:根外的不排除任何文件
    expect(compileSearchPathFilter('', '/elsewhere', '/w/proj')!('a.ts')).toBe(true);
    expect(compileSearchPathFilter('', '/w/proj/vendor', '/w/proj')!('vendor/x.js')).toBe(false);
  });
  it('编译不了的 glob(写反的字符范围)永不匹配,同列表其余项照常生效;不抛错', () => {
    expect(compileGlobList('[z-a]')!('z')).toBe(false);
    const f = compileGlobList('*.txt, [b-a]')!;
    expect(f('a.txt')).toBe(true);
    expect(f('b')).toBe(false);
    expect(compileSearchPathFilter('', '[z-a]')!('a.ts')).toBe(true);
  });
  it('排除优先于包含', () => {
    const f = compileSearchPathFilter('src', '*.test.ts')!;
    expect(f('src/a.ts')).toBe(true);
    expect(f('src/a.test.ts')).toBe(false);
    expect(f('lib/a.ts')).toBe(false);
    expect(compileSearchPathFilter('', 'vendor')!('vendor/x.js')).toBe(false);
  });
});

describe('推送事件形态守卫', () => {
  const match = { line: 1, column: 1, length: 1, preview: 'a', previewStart: 0, previewLength: 1 };
  it('合法事件放行', () => {
    expect(isSearchEvent({ searchId: 's', kind: 'files', files: [{ path: '/w/a', relPath: 'a', matches: [match] }] })).toBe(true);
    expect(isSearchEvent({ searchId: 's', kind: 'done', limitHit: false, filesLimitHit: false })).toBe(true);
    expect(isSearchEvent({ searchId: 's', kind: 'error', code: 'X', message: 'm' })).toBe(true);
    const done = { searchId: 's', kind: 'done', limitHit: false, filesLimitHit: false };
    expect(isSearchEvent({ ...done, skippedLargeCount: 3, skippedLargePaths: ['/w/big.log'] })).toBe(true);
  });
  it('done 的跳过大文件字段畸形 → 丢弃(计数须非负整数;路径须字符串且不超过上报上限)', () => {
    const done = { searchId: 's', kind: 'done', limitHit: false, filesLimitHit: false };
    expect(isSearchEvent({ ...done, skippedLargeCount: -1 })).toBe(false);
    expect(isSearchEvent({ ...done, skippedLargeCount: 1.5 })).toBe(false);
    expect(isSearchEvent({ ...done, skippedLargePaths: [1] })).toBe(false);
    expect(isSearchEvent({ ...done, skippedLargePaths: Array.from({ length: SEARCH_SKIPPED_LARGE_REPORT_MAX + 1 }, () => '/w/x') })).toBe(false);
  });
  it('畸形事件丢弃', () => {
    expect(isSearchEvent(null)).toBe(false);
    expect(isSearchEvent({ searchId: 1, kind: 'done', limitHit: false, filesLimitHit: false })).toBe(false);
    expect(isSearchEvent({ searchId: 's', kind: 'nope' })).toBe(false);
    expect(isSearchEvent({ searchId: 's', kind: 'files', files: [{ path: '/w/a', relPath: 'a', matches: [{ ...match, line: -1 }] }] })).toBe(false);
    expect(isSearchEvent({ searchId: 'x'.repeat(65), kind: 'done', limitHit: false, filesLimitHit: false })).toBe(false);
  });
});
