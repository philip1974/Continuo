// BDD: terminal-file-links / 1 从终端行文本识别文件路径与行列后缀
import { describe, expect, it } from 'vitest';
import {
  MAX_LINK_LINE_LENGTH,
  MAX_LINKS_PER_LINE,
  parseTerminalFileLinks,
} from '@/panels/Terminal/terminal-file-links';
import { cpuMs } from '../_helpers/cpu-time';

const pick = (text: string) =>
  parseTerminalFileLinks(text).map((l) => ({ path: l.path, line: l.line, column: l.column, text: text.slice(l.start, l.end) }));

// 第 93 轮:带行列后缀时路径末尾的 `.` `"` `'` `]` 不剥,整段解析不到、无后缀那一遍又被范围重叠挡掉 → 没有链接
describe('带后缀的路径末尾是 . " \' ] → 剥掉的另作候选(VSCode specialEndCharRegex)', () => {
  it.each([
    ['Updated src/a.ts. 12 lines changed', 12],
    ['"file": "src/a.ts", 3', 3],
    ['[src/a.ts] 3', 3],
    ['src/a.ts.:3', 3],
  ])('%s', (text, line) => {
    expect(parseTerminalFileLinks(text).filter((l) => l.path === 'src/a.ts' && l.line === line)).toHaveLength(1);
  });

  // 第 94 轮(上一提交的回归):剥后仍带引号 / 左方括号的整段不是路径,占住范围把无后缀那一遍的真实文件挡掉
  it.each([
    ['modules["index.js"] 12 KiB', 'index.js'],
    ["file='main.py' 3", 'main.py'],
    ['--config="tsconfig.json". 3 errors', 'tsconfig.json'],
    ['x["a.b"] 3', 'a.b'],
  ])('%s → 仍识别出 %s,没有带引号的垃圾候选', (text, path) => {
    const links = parseTerminalFileLinks(text);
    expect(links.map((l) => l.path)).toContain(path);
    expect(links.filter((l) => /["']/.test(l.path))).toEqual([]);
  });

  it.each(['arr[src/a.ts]:3', 'foo[src/a.ts] 3', 'see(src/a.ts. 3 errors)'])('括号之后的候选同样剥:%s', (text) => {
    expect(parseTerminalFileLinks(text).filter((l) => l.path === 'src/a.ts' && l.line === 3)).toHaveLength(1);
  });

  // 第 95 轮(上一提交的回归):文件名 / 路径里带配对的方括号、词中的撇号
  it.each([
    ['saved report[1].pdf. 3 pages', 'report[1].pdf'],
    ['Updated app/[id]/page.tsx. 12 lines', 'app/[id]/page.tsx'],
    ['"app/[id]/page.tsx", 3', 'app/[id]/page.tsx'],
    ["src/don't.md. 3", "src/don't.md"],
  ])('%s → %s', (text, path) => {
    expect(parseTerminalFileLinks(text).map((l) => l.path)).toContain(path);
  });

  it('名额:多个尾字符的中间候选排后,不挤掉同一行后面的链接', () => {
    const text = 'src/a.ts... 3 errors, src/b.tsx... 2 errors, lib/x.rs... 1 error; see README.md and docs/guide.md';
    const paths = parseTerminalFileLinks(text).map((l) => l.path);
    for (const p of ['src/a.ts', 'src/b.tsx', 'lib/x.rs', 'README.md', 'docs/guide.md']) expect(paths).toContain(p);
  });

  it('括号数 × 尾字符数不组合爆炸(此前 1000 字符的一行 8 秒)', () => {
    const text = '(a/b'.repeat(100) + '.'.repeat(600) + ':3';
    const ms = cpuMs(() => parseTerminalFileLinks(text));
    expect(ms).toBeLessThan(500);
  });

  it('名额:带尾字符的原串排在后面,不挤掉同一行别的链接', () => {
    const text = [0, 1, 2, 3, 4].map((i) => `"p/a${i}.ts", ${i + 1}`).join(' ') + ' ' + [0, 1, 2, 3, 4].map((i) => `p/b${i}.ts:${i + 1}`).join(' ');
    const paths = parseTerminalFileLinks(text).map((l) => l.path);
    for (let i = 0; i < 5; i += 1) {
      expect(paths).toContain(`p/a${i}.ts`);
      expect(paths).toContain(`p/b${i}.ts`);
    }
  });

  it('末尾没有这些字符的不多出候选', () => {
    expect(parseTerminalFileLinks('src/a.ts:3')).toHaveLength(1);
  });
});

describe('路径 + 行列后缀', () => {
  it('src/a.ts:2:5、long.ts:300、./file-2.ts(1,3)', () => {
    expect(pick('src/a.ts:2:5')).toEqual([{ path: 'src/a.ts', line: 2, column: 5, text: 'src/a.ts:2:5' }]);
    expect(pick('long.ts:300')).toEqual([{ path: 'long.ts', line: 300, column: undefined, text: 'long.ts:300' }]);
    expect(pick('./file-2.ts(1,3)')).toEqual([{ path: './file-2.ts', line: 1, column: 3, text: './file-2.ts(1,3)' }]);
  });
  it('(line, col) / (line) / 无后缀;绝对、~、../、Windows 盘符路径', () => {
    expect(pick('at x.ts(10, 4)')[0]).toMatchObject({ path: 'x.ts', line: 10, column: 4 });
    expect(pick('x.ts(7)')[0]).toMatchObject({ path: 'x.ts', line: 7, column: undefined });
    expect(pick('/abs/dir/f.py')[0]).toMatchObject({ path: '/abs/dir/f.py', line: undefined });
    expect(pick('~/notes.md:3')[0]).toMatchObject({ path: '~/notes.md', line: 3 });
    expect(pick('../up/Makefile')[0]).toMatchObject({ path: '../up/Makefile' });
    expect(pick('C:\\w\\a.ts:4:2')[0]).toMatchObject({ path: 'C:\\w\\a.ts', line: 4, column: 2 });
  });
  it('一行多个;编译器 / 堆栈常见形态(引号、括号包裹)', () => {
    expect(pick('error in src/a.ts:1:2 and lib/b.js:3').map((l) => l.text)).toEqual(['src/a.ts:1:2', 'lib/b.js:3']);
    expect(pick('    at fn (/w/src/x.ts:12:7)').map((l) => l.text)).toEqual(['/w/src/x.ts:12:7']);
  });
});

// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/workbench/contrib/terminalContrib/links/test/browser/terminalLinkParsing.test.ts 的 testLinks(带后缀的全部条目;
// 路径 `foo` 换成 `/w/foo.ts`,339 = 行、12 = 列)。[链接, 有行号, 有列号]
const VSCODE_SUFFIX_LINKS: ReadonlyArray<readonly [string, boolean, boolean]> = [
  ['foo:339', true, false],
  ['foo:339:12', true, true],
  ['foo:339:12-789', true, true],
  ['foo:339.12', true, true],
  ['foo:339.12-789', true, true],
  ['foo:339.12-341.789', true, true],
  ['foo#339', true, false],
  ['foo#339:12', true, true],
  ['foo#339:12-789', true, true],
  ['foo#339.12', true, true],
  ['foo#339.12-789', true, true],
  ['foo#339.12-341.789', true, true],
  ['foo 339', true, false],
  ['foo 339:12', true, true],
  ['foo 339:12-789', true, true],
  ['foo 339.12', true, true],
  ['foo 339.12-789', true, true],
  ['foo 339.12-341.789', true, true],
  ['foo, 339', true, false],
  // Double quotes
  ['"foo",339', true, false],
  ['"foo",339:12', true, true],
  ['"foo",339.12', true, true],
  ['"foo", line 339', true, false],
  ['"foo", line 339, col 12', true, true],
  ['"foo", line 339, column 12', true, true],
  ['"foo":line 339', true, false],
  ['"foo":line 339, col 12', true, true],
  ['"foo":line 339, column 12', true, true],
  ['"foo": line 339', true, false],
  ['"foo": line 339, col 12', true, true],
  ['"foo": line 339, column 12', true, true],
  ['"foo" on line 339', true, false],
  ['"foo" on line 339, col 12', true, true],
  ['"foo" on line 339, column 12', true, true],
  ['"foo" line 339', true, false],
  ['"foo" line 339 column 12', true, true],
  // Single quotes
  ['\'foo\',339', true, false],
  ['\'foo\',339:12', true, true],
  ['\'foo\',339.12', true, true],
  ['\'foo\', line 339', true, false],
  ['\'foo\', line 339, col 12', true, true],
  ['\'foo\', line 339, column 12', true, true],
  ['\'foo\':line 339', true, false],
  ['\'foo\':line 339, col 12', true, true],
  ['\'foo\':line 339, column 12', true, true],
  ['\'foo\': line 339', true, false],
  ['\'foo\': line 339, col 12', true, true],
  ['\'foo\': line 339, column 12', true, true],
  ['\'foo\' on line 339', true, false],
  ['\'foo\' on line 339, col 12', true, true],
  ['\'foo\' on line 339, column 12', true, true],
  ['\'foo\' line 339', true, false],
  ['\'foo\' line 339 column 12', true, true],
  // No quotes
  ['foo, line 339', true, false],
  ['foo, line 339, col 12', true, true],
  ['foo, line 339, column 12', true, true],
  ['foo:line 339', true, false],
  ['foo:line 339, col 12', true, true],
  ['foo:line 339, column 12', true, true],
  ['foo: line 339', true, false],
  ['foo: line 339, col 12', true, true],
  ['foo: line 339, column 12', true, true],
  ['foo on line 339', true, false],
  ['foo on line 339, col 12', true, true],
  ['foo on line 339, column 12', true, true],
  ['foo line 339', true, false],
  ['foo line 339 column 12', true, true],
  // Parentheses
  ['foo(339)', true, false],
  ['foo(339,12)', true, true],
  ['foo(339, 12)', true, true],
  ['foo (339)', true, false],
  ['foo (339,12)', true, true],
  ['foo (339, 12)', true, true],
  ['foo: (339)', true, false],
  ['foo: (339,12)', true, true],
  ['foo: (339, 12)', true, true],
  ['foo(339:12)', true, true],
  ['foo (339:12)', true, true],
  // Square brackets
  ['foo[339]', true, false],
  ['foo[339,12]', true, true],
  ['foo[339, 12]', true, true],
  ['foo [339]', true, false],
  ['foo [339,12]', true, true],
  ['foo [339, 12]', true, true],
  ['foo: [339]', true, false],
  ['foo: [339,12]', true, true],
  ['foo: [339, 12]', true, true],
  ['foo[339:12]', true, true],
  ['foo [339:12]', true, true],
  // OCaml-style
  ['"foo", line 339, character 12', true, true],
  ['"foo", line 339, characters 12-789', true, true],
  ['"foo", lines 339-341', true, false],
  ['"foo", lines 339-341, characters 12-789', true, true],
  // Non-breaking space
  ['foo\u00A0339:12', true, true],
  ['"foo" on line 339,\u00A0column 12', true, true],
  ['\'foo\' on line\u00A0339, column 12', true, true],
  ['foo (339,\u00A012)', true, true],
  ['foo\u00A0[339, 12]', true, true],
];

describe('VSCode 行列后缀全集(terminalLinkParsing lineAndColumnRegexClauses)', () => {
  it.each(VSCODE_SUFFIX_LINKS)('`%s`', (link, hasRow, hasCol) => {
    const text = link.replace('foo', '/w/foo.ts');
    expect(pick(text)).toEqual([
      { path: '/w/foo.ts', line: hasRow ? 339 : undefined, column: hasCol ? 12 : undefined, text },
    ]);
  });
});

describe('Python traceback / bash / 编译器报错的行号', () => {
  it('Python:File "…", line N(链接含路径前的引号)', () => {
    expect(pick('  File "/w/y.py", line 3, in <module>')).toEqual([
      { path: '/w/y.py', line: 3, column: undefined, text: '"/w/y.py", line 3' },
    ]);
  });
  it('bash:./run.sh: line N:', () => {
    expect(pick('./run.sh: line 3: foo: command not found')).toEqual([
      { path: './run.sh', line: 3, column: undefined, text: './run.sh: line 3' },
    ]);
  });
  it('OCaml:lines / characters;多重引号前缀只留与后缀相同的那个', () => {
    expect(pick('File "src/m.ml", lines 4-6, characters 2-9:')[0]).toMatchObject({ path: 'src/m.ml', line: 4, column: 2 });
    expect(pick(`echo '"src/a.ts", line 5, col 6'`)[0]).toMatchObject({ path: 'src/a.ts', text: '"src/a.ts", line 5, col 6' });
  });
  it('后缀后紧跟 / 不是行列(端口号 / git diff 前缀);路径中的左括号之后也作候选', () => {
    expect(pick('see https://example.com:8080/a/b.ts')).toEqual([]);
    expect(pick('foo(src/x.ts:3').map((l) => l.path)).toEqual(['foo(src/x.ts', 'src/x.ts']);
  });
});

describe('file:// URI(Node ESM 栈帧 / 报错头;VSCode 按 URI.parse → fsPath 转本地路径)', () => {
  it('ESM 栈帧 `at file:///…:3:7`、`at fn (file:///…:3:7)`、报错头 `file:///…:3`', () => {
    expect(pick('    at file:///Users/u/p/src/esm.mjs:3:7')).toEqual([
      { path: '/Users/u/p/src/esm.mjs', line: 3, column: 7, text: 'file:///Users/u/p/src/esm.mjs:3:7' },
    ]);
    expect(pick('    at main (file:///w/a.mjs:12:5)')).toEqual([
      { path: '/w/a.mjs', line: 12, column: 5, text: 'file:///w/a.mjs:12:5' },
    ]);
    expect(pick('file:///w/esm.mjs:3')).toEqual([{ path: '/w/esm.mjs', line: 3, column: undefined, text: 'file:///w/esm.mjs:3' }]);
  });
  it('百分号编码解码(%20 → 空格、非 ASCII);file://localhost/;Windows file:///C:/ 去掉前导斜杠', () => {
    expect(pick('at file:///w/my%20dir/%E4%B8%AD.mjs:3:7')[0]).toMatchObject({ path: '/w/my dir/中.mjs', line: 3, column: 7 });
    expect(pick('file://localhost/w/a.mjs:2')[0]).toMatchObject({ path: '/w/a.mjs', line: 2 });
    expect(pick('at file:///C:/w/a.mjs:2:1')[0]).toMatchObject({ path: 'C:/w/a.mjs', line: 2, column: 1 });
  });
  it('无行列后缀的 file:// 路径同样转换(链接范围含 file:// 前缀)', () => {
    expect(pick('see file:///w/my%20dir/a.mjs done')).toEqual([
      { path: '/w/my dir/a.mjs', line: undefined, column: undefined, text: 'file:///w/my%20dir/a.mjs' },
    ]);
    expect(pick('file:///C:/w/a.mjs')[0]).toMatchObject({ path: 'C:/w/a.mjs', text: 'file:///C:/w/a.mjs' });
  });
  it('file:// 路径里的 & ! * 不截断(pathToFileURL 不编码它们;VSCode 的排除字符只用于无后缀本地路径)', () => {
    expect(pick('see file:///w/R&D/a.ts done')).toEqual([
      { path: '/w/R&D/a.ts', line: undefined, column: undefined, text: 'file:///w/R&D/a.ts' },
    ]);
    expect(pick('file:///w/a!b*c.ts')).toEqual([
      { path: '/w/a!b*c.ts', line: undefined, column: undefined, text: 'file:///w/a!b*c.ts' },
    ]);
    expect(pick('at file:///w/R&D/a.mjs:3:7')[0]).toMatchObject({ path: '/w/R&D/a.mjs', line: 3, column: 7 });
  });
  it('不能转成本地路径的不算(其它主机、编码的分隔符、非法编码);其它 scheme 仍交给 WebLinksAddon', () => {
    expect(pick('file://host/w/a.mjs:1')).toEqual([]);
    expect(pick('file:///w/a%2Fb.mjs:1')).toEqual([]);
    expect(pick('file:///w/a%E0%A4.mjs:1')).toEqual([]);
    expect(pick('vscode://file/w/a.mjs:1')).toEqual([]);
  });
});

describe('排除误报', () => {
  it('纯数字 / 版本号 / 无扩展名无分隔符的词不是候选', () => {
    expect(pick('1999 3.14 v1.2 hello world')).toEqual([]);
  });
  // VSCode detectLinksViaSuffix 不要求扩展名:make / docker 报错里的 `Makefile:12`、`Dockerfile:5` 此前不出链接
  it('`:行号` 后缀前的无扩展名文件名是候选(Makefile:12);时间 12:30、其它后缀形态的普通词不是', () => {
    expect(pick('Makefile:12: *** missing separator.  Stop.')).toEqual([{ path: 'Makefile', line: 12, column: undefined, text: 'Makefile:12' }]);
    expect(pick('make: *** [Makefile:12: all] Error 1').map((l) => l.text)).toEqual(['Makefile:12']);
    expect(pick('Dockerfile:5')[0]).toMatchObject({ path: 'Dockerfile', line: 5 });
    expect(pick('at 12:30 took 5 seconds')).toEqual([]);
  });
  // 裸词候选(多是 host:port 一类误报)此前与路径同等占名额,一行十来个就把真正的路径挤掉
  it('名额先给像路径的候选,裸词只填剩余名额', () => {
    const ports = 'web:8080 api:9000 db:5432 mq:5672 es:9200 redis:6379 mysql:3306 kibana:5601 grafana:3000 cache:11211';
    const got = pick(`${ports} see src/app.ts:3`).map((l) => l.text);
    expect(got).toHaveLength(MAX_LINKS_PER_LINE);
    expect(got).toContain('src/app.ts:3');
    expect(got[got.length - 1]).toBe('src/app.ts:3'); // 仍按位置排序
  });
  it('URL 的片段不当路径(交给 WebLinksAddon);foo:bar 的 bar 不算', () => {
    expect(pick('see https://example.com/a/b.ts')).toEqual([]);
    expect(pick('key:value.ts')).toEqual([]);
  });
  it('路径后紧跟 ? ! * & 不算进路径(同 VSCode ExcludedPathCharactersClause);URL 查询串里的片段仍不算', () => {
    expect(pick('Did you mean src/multi.ts?')).toEqual([
      { path: 'src/multi.ts', line: undefined, column: undefined, text: 'src/multi.ts' },
    ]);
    expect(pick('src/a.ts! src/b.ts* src/c.ts&&src/d.ts').map((l) => l.path)).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
      'src/d.ts',
    ]);
    expect(pick('see https://example.com/a?next=src/x.ts&y=b/c.ts')).toEqual([]);
  });
  it('紧贴 URL 之后(不隔空白)的路径照常识别:URL 在 " ) > , \' 等处结束(同 WebLinksAddon 的 URL 正则)', () => {
    const only = { path: 'src/a.ts', line: undefined, column: undefined, text: 'src/a.ts' };
    expect(pick('{"url":"https://x.com","file":"src/a.ts"}')).toEqual([only]);
    expect(pick('[https://x.com](src/a.ts)')).toEqual([only]);
    expect(pick('<https://x.com>,src/a.ts')).toEqual([only]);
    expect(pick("'https://x.com/p','src/a.ts'")).toEqual([only]);
    // 仍在 URL 里的片段不算(逗号只在 URL 末尾才断开)
    expect(pick('https://x.com/a,src/a.ts')).toEqual([]);
  });
  it('git diff 文件头去掉 a/ b/ 等前缀(同 VSCode detectPathsNoSuffix gitDiffLineRegex)', () => {
    expect(pick('--- a/src/multi.ts')).toEqual([
      { path: 'src/multi.ts', line: undefined, column: undefined, text: 'src/multi.ts' },
    ]);
    expect(pick('+++ b/src/multi.ts')[0]).toMatchObject({ path: 'src/multi.ts', text: 'src/multi.ts' });
    expect(pick('+++ w/src/multi.ts')[0]).toMatchObject({ path: 'src/multi.ts' });
    expect(pick('diff --git a/src/x.ts b/src/x.ts').map((l) => l.text)).toEqual(['src/x.ts', 'src/x.ts']);
    // 不是文件头的行不去前缀
    expect(pick('see a/src/x.ts')[0]).toMatchObject({ path: 'a/src/x.ts' });
    expect(pick('--- x/src/x.ts')[0]).toMatchObject({ path: 'x/src/x.ts' });
  });
  // 一行多个 `（文件:行）`:后缀前的路径从最后一个没配对的全角左括号之后起。此前每个后缀都生成一个从行首起的垃圾候选,第 6 个被挤出名额
  it('一行六个全角括号包住的 `文件:行` 都出链接,没有从行首起的垃圾候选', () => {
    const text = '修改了（src/a.ts:1）和（src/b.ts:2）和（src/c.ts:3）和（src/d.ts:4）和（src/e.ts:5）和（src/f.ts:6）';
    expect(pick(text).map((l) => l.text)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'].map((x, i) => `src/${x}.ts:${i + 1}`));
  });

  // 括号前一段像路径、没有闭合过的全角括号 → 整段也作候选(`/p/资料（旧/a.py` 本身就是路径,VSCode 取整段;上轮截断丢了整段)
  it('含不配对全角左括号的路径:整段与括号后一段都作候选', () => {
    const p = (t: string) => pick(t).map((l) => ({ path: l.path, line: l.line }));
    expect(p('File "/p/资料（旧/a.py", line 3')).toEqual(expect.arrayContaining([{ path: '/p/资料（旧/a.py', line: 3 }, { path: '旧/a.py', line: 3 }]));
    expect(p('src/资料（旧/a.ts:3')).toEqual(expect.arrayContaining([{ path: 'src/资料（旧/a.ts', line: 3 }, { path: '旧/a.ts', line: 3 }]));
    expect(pick('"/p/资料（旧/a.py", line 3').map((l) => l.text)).toEqual(['"/p/资料（旧/a.py", line 3', '"/p/资料（旧/a.py", line 3']);
  });

  // 上轮把截断挪到剥引号之后:括号前一段不是路径时链接仍从引号起,b.ts 的链接盖住了 a.ts 的;整段候选与括号后那段同等占名额,
  // 同一行后面的路径被挤掉
  it('引号前缀 + 括号前不是路径:链接从括号后起、互不重叠;整段候选只填剩余名额', () => {
    expect(pick('"修改了（src/a.ts:1）和（src/b.ts:2').map((l) => l.text)).toEqual(['src/a.ts:1', 'src/b.ts:2']);
    const text = 'a/（b.ts:1 a/（c.ts:2 a/（d.ts:3 a/（e.ts:4 a/（f.ts:5 src/z.ts:9';
    const texts = pick(text).map((l) => l.text);
    expect(texts).toEqual(expect.arrayContaining(['b.ts:1', 'c.ts:2', 'd.ts:3', 'e.ts:4', 'f.ts:5', 'src/z.ts:9']));
    expect(texts).toHaveLength(10);
  });

  // 病态括号串:剥边此前每剥一个字符都重数整串(近似立方),悬停一行卡住渲染进程 1s 以上
  it('长串全角括号不致卡住', () => {
    const ms = cpuMs(() => {
      parseTerminalFileLinks('（a/b:1'.repeat(230));
      parseTerminalFileLinks(`x${'（'.repeat(990)}a/b${'）'.repeat(990)}`);
    });
    expect(ms).toBeLessThan(1000);
  });

  // VSCode ExcludedPathCharactersClause:`[ ] { }` 只是不能开头。此前无后缀的 `app/[slug]/page.tsx` 被拆成 `app/` 与 `/page.tsx`
  it('路径中间的方括号 / 花括号(Next.js 动态路由)属于路径;开头的、末尾多出来的不算', () => {
    const paths = (text: string) => pick(text).map((l) => l.text);
    expect(paths('modified:   app/[slug]/page.tsx')).toEqual(['app/[slug]/page.tsx']);
    expect(paths('src/pages/[...slug].tsx')).toEqual(['src/pages/[...slug].tsx']);
    expect(paths('src/{a}/b.ts')).toEqual(['src/{a}/b.ts']);
    expect(paths('[see src/a.ts]')).toEqual(['src/a.ts']);
    expect(paths('{src/a.ts}')).toEqual(['src/a.ts']);
    // 带后缀的照旧(括号之后的部分另作候选,同 VSCode detectLinksViaSuffix,由解析确认存在)
    expect(paths('app/[slug]/page.tsx:3')).toContain('app/[slug]/page.tsx:3');
  });
  // 中文输出的句末 `。`、括注 `（…）`、引号 `“…”` 此前被算进路径,解析不到 → 不出链接(URL 侧早已排除同一组标点)
  it('中文全角标点 / 括号 / 引号不属于路径(有无行列后缀都一样)', () => {
    const paths = (text: string) => pick(text).map((l) => l.text);
    expect(paths('已修改 src/a.ts。')).toEqual(['src/a.ts']);
    expect(paths('见 src/a.ts，然后')).toEqual(['src/a.ts']);
    expect(paths('（src/a.ts） 「src/b.ts」 “src/c.ts” src/d.ts；')).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']);
    expect(pick('文件：src/a.ts:3')).toEqual([{ path: 'src/a.ts', line: 3, column: undefined, text: 'src/a.ts:3' }]);
    expect(paths('（src/a.ts:3）')).toEqual(['src/a.ts:3']);
  });
  // 全角括号 / ～ / … 在文件名中间很常见:此前一并排除,`docs/报告（终版）.md` 被截成 `docs/报告` + `.md`
  it('文件名中间的全角括号 / ～ / … 属于路径;两端未配对的括号与末尾省略号不算', () => {
    const paths = (text: string) => pick(text).map((l) => l.text);
    expect(paths('docs/报告（终版）.md')).toEqual(['docs/报告（终版）.md']);
    expect(paths('img/截图（1）.png:3')).toEqual(['img/截图（1）.png:3']);
    expect(paths('notes/第1～3章.md a/Untitled…copy.txt')).toEqual(['notes/第1～3章.md', 'a/Untitled…copy.txt']);
    expect(paths('（docs/报告（终版）.md） see src/a.ts…')).toEqual(['docs/报告（终版）.md', 'src/a.ts']);
    expect(paths('file:///tmp/a.ts。')).toEqual(['file:///tmp/a.ts']);
    // 中文字紧贴包住路径的全角括号 / 书名号(上一修复后整串成了候选,解析不到);括号前的句末点同样剥掉
    expect(paths('修改了（src/a.ts）')).toEqual(['src/a.ts']);
    expect(paths('见「src/a.ts」 ｀src/b.ts｀')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(paths('见「src/a.ts:3」')).toContain('src/a.ts:3');
    expect(paths('文件（src/a.ts:3）')).toContain('src/a.ts:3');
    expect(paths('（src/a.ts.） 「see src/b.ts.」 src/c.ts.…')).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    expect(paths('改了docs/报告（终版）.md')).toEqual(['改了docs/报告（终版）.md']);
    // 一串里多个包住路径的括号、括号里的文件名自带全角括号(上一修复只看「之后有没有右括号」)
    expect(paths('修改了（src/a.ts）和（src/b.ts）')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(paths('修改了（src/报告（终版）.md）')).toEqual(['src/报告（终版）.md']);
    expect(paths('改了notes（a.md）.txt')).toEqual(['改了notes（a.md）.txt']);
    // 闭合括号里的路径不带后面别的路径的行号(此前 a.ts 套上 `:4`,链接横跨到 b.ts:4,悬停 b.ts:4 打开 a.ts 第 4 行);行首的括号对、
    // 冒号之后的括号对同样识别
    expect(pick('修改了（src/a.ts）和（src/b.ts:4）')).toEqual(
      expect.arrayContaining([
        { path: 'src/a.ts', line: undefined, column: undefined, text: 'src/a.ts' },
        { path: 'src/b.ts', line: 4, column: undefined, text: 'src/b.ts:4' },
      ]),
    );
    expect(pick('修改了（src/a.ts）和（src/b.ts:4）').filter((l) => l.path === 'src/a.ts')).toHaveLength(1);
    expect(paths('（src/a.ts）和（src/b.ts）')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(paths('「src/a.ts」和「src/b.ts」')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(paths('修改了（src/a.ts:3）和（src/b.ts）')).toEqual(expect.arrayContaining(['src/a.ts:3', 'src/b.ts']));
    expect(paths('see foo:bar/x.ts')).toEqual([]);
    // 行首的括号对后面跟带行号的路径(此前只认出一条不存在的长候选和 b.ts:4,a.ts 丢了);三对时不重复、不出现字面值带 `:4` 的候选
    expect(pick('（src/a.ts）和（src/b.ts:4）')).toEqual(
      expect.arrayContaining([
        { path: 'src/a.ts', line: undefined, column: undefined, text: 'src/a.ts' },
        { path: 'src/b.ts', line: 4, column: undefined, text: 'src/b.ts:4' },
      ]),
    );
    expect(paths('（a.ts）（b.ts:3）')).toEqual(expect.arrayContaining(['a.ts', 'b.ts:3']));
    const three = paths('修改了（src/a.ts）和（src/b.ts:4）和（src/c.ts:5）');
    expect(three.filter((p) => p === 'src/a.ts')).toHaveLength(1);
    expect(three).toEqual(expect.arrayContaining(['src/a.ts', 'src/b.ts:4', 'src/c.ts:5']));
    expect(pick('修改了（src/a.ts）和（src/b.ts:4）和（src/c.ts:5）').filter((l) => l.path === 'src/b.ts:4')).toEqual([]);
    // 有引号前缀:括号前后两个候选范围相同、路径不同,都保留(上一修复按范围去重,丢了括号后的那个)
    expect(pick('"foo(bar/x.py", line 3').map((l) => l.path)).toEqual(expect.arrayContaining(['foo(bar/x.py', 'bar/x.py']));
    expect(pick("'（src/a.ts' on line 3").map((l) => l.path)).toContain('src/a.ts');
    expect(paths('see https://x.com/a。src/b.ts')).toEqual(['src/b.ts']);
  });
  it('句末的点不属于路径;行号 0 视为无行号', () => {
    expect(pick('see src/a.ts.')[0]).toMatchObject({ path: 'src/a.ts', text: 'src/a.ts' });
    expect(pick('a.ts:0')[0]).toMatchObject({ path: 'a.ts', line: undefined });
  });
  it('每行最多 MAX_LINKS_PER_LINE 个;超长行不扫描', () => {
    const many = Array.from({ length: 20 }, (_, i) => `f${i}.ts`).join(' ');
    expect(parseTerminalFileLinks(many)).toHaveLength(MAX_LINKS_PER_LINE);
    expect(parseTerminalFileLinks(`src/a.ts ${'x'.repeat(MAX_LINK_LINE_LENGTH)}`)).toEqual([]);
  });
});
