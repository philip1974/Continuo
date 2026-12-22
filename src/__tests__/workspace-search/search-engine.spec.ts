// BDD: workspace-search / 4 搜索引擎(worker 内运行;这里直接调用):排除规则、跳过的文件、行列与预览、限额、分批
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTextSearch, type TextSearchOptions } from '../../../electron/main/search/text-search';
import { searchOpenEditors } from '../../panels/Search/open-editor-search';
import {
  buildSearchRegExp,
  SEARCH_MAX_FILE_BYTES,
  SEARCH_MAX_RESULTS,
  SEARCH_WHOLE_READ_BYTES,
  SEARCH_MAX_RESULTS_PER_FILE,
  SEARCH_PREVIEW_LEAD,
  SEARCH_PREVIEW_MAX,
  type SearchFileResult,
  type SearchQuery,
} from '../../../electron/shared/workspace-search';
import { SEARCH_DEFAULT_EXCLUDE } from '../../../electron/shared/fs-limits';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ws-search-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(rel: string, content: string | Buffer): void {
  const full = path.join(root, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const query = (pattern: string, o: Partial<SearchQuery> = {}): SearchQuery => ({
  pattern,
  isRegex: false,
  matchCase: false,
  wholeWord: false,
  include: '',
  exclude: '',
  ...o,
});

async function search(q: SearchQuery, extra: Partial<TextSearchOptions> = {}) {
  const batches: SearchFileResult[][] = [];
  const summary = await runTextSearch({ root, query: q, onFiles: (files) => batches.push([...files]), ...extra });
  const files = batches.flat();
  return { summary, batches, files, rel: files.map((f) => f.relPath).sort() };
}

/** 测试用的小上限(不建大文件):> 4 KiB 跳过,> 1 KiB 流式读,每块 256 字节。 */
const SMALL_LIMITS = { maxBytes: 4096, wholeReadBytes: 1024, chunkBytes: 256 } as const;
/** 流式读但不触大小上限。 */
const STREAM_LIMITS = { maxBytes: 1 << 20, wholeReadBytes: 1024, chunkBytes: 256 } as const;

describe('排除规则与跳过的文件', () => {
  // VSCode files.exclude + search.exclude 默认:只排除版本控制元数据、node_modules、bower_components;构建产物目录不硬排除
  //(第八十四轮审计 B:被跟踪的 build/ 源码搜不到),生成物靠 .gitignore(见 search-ignore-files)
  it('无深度限制(VSCode / ripgrep 同):嵌套 40 层的文件照常搜到', async () => {
    const rel = `${Array.from({ length: 40 }, (_, i) => `d${i}`).join('/')}/deep.ts`;
    write(rel, 'needle');
    write('top.ts', 'needle');
    expect((await search(query('needle'))).rel).toEqual([rel, 'top.ts'].sort());
  });

  it('默认排除表 = VSCode files.exclude + search.exclude:.git / node_modules / bower_components 不搜;dist / out / build / .next 照常搜', async () => {
    expect(SEARCH_DEFAULT_EXCLUDE).toEqual(expect.arrayContaining(['.git', 'node_modules', 'bower_components']));
    write('src/a.ts', 'needle');
    for (const dir of ['.git', 'node_modules/pkg', 'pkg/node_modules/dep', 'bower_components/lib']) write(`${dir}/x.ts`, 'needle');
    for (const dir of ['dist', 'out', 'build', '.next', '.cache', '.vite']) write(`${dir}/x.ts`, 'needle');
    expect((await search(query('needle'))).rel).toEqual(
      ['.cache/x.ts', '.next/x.ts', '.vite/x.ts', 'build/x.ts', 'dist/x.ts', 'out/x.ts', 'src/a.ts'].sort(),
    );
  });

  it('二进制(含 NUL)、非 UTF-8、超过大小上限的文件跳过', async () => {
    write('ok.txt', 'needle');
    write('bin.dat', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0x00, 0x01]));
    write('latin1.txt', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0xe9, 0xff]));
    write('big.txt', `needle\n${'x'.repeat(4096)}`);
    expect((await search(query('needle'), { fileLimits: SMALL_LIMITS })).rel).toEqual(['ok.txt']);
  });

  it('因超过大小上限跳过的文件计数并报告路径(其它原因的跳过不计;renderer 据此提示「已跳过 N 个大文件」)', async () => {
    write('ok.txt', 'needle');
    write('bin.dat', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0x00, 0x01]));
    write('big.txt', `needle\n${'x'.repeat(4096)}`);
    write('sub/big.log', 'y'.repeat(4097));
    write('sub/excluded.big', 'y'.repeat(4097));
    const { summary } = await search(query('needle', { exclude: '*.big' }), { fileLimits: SMALL_LIMITS });
    expect(summary.skippedLargeCount).toBe(2);
    expect([...summary.skippedLargePaths].sort()).toEqual([path.join(root, 'big.txt'), path.join(root, 'sub/big.log')].sort());
  });

  // VSCode / ripgrep:二进制文件静默跳过,不出现在「已跳过的大文件」提示里(第五十三轮:1 MiB 以上的二进制被计入)
  it('超过大小上限的二进制(开头含 NUL)静默跳过、不计入大文件;带 UTF-16 BOM 的大文件仍计入', async () => {
    write('big.bin', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]), Buffer.alloc(4096, 0x41)]));
    write('big-utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('needle\n'.repeat(400), 'utf16le')]));
    write('big.txt', `needle\n${'x'.repeat(4096)}`);
    const { summary } = await search(query('needle'), { fileLimits: SMALL_LIMITS });
    expect(summary.skippedLargeCount).toBe(2);
    expect([...summary.skippedLargePaths].sort()).toEqual([path.join(root, 'big-utf16.txt'), path.join(root, 'big.txt')].sort());
  });

  // VSCode search.followSymlinks 默认开(ripgrep --follow):链接到的文件 / 目录照常搜(含指向工作区外的),结果路径是链接路径;
  // FIFO 等非普通文件不读
  it.skipIf(process.platform === 'win32')('跟随符号链接(文件 / 目录,含工作区外);结果用链接路径;FIFO 不读', async () => {
    write('real/a.txt', 'needle');
    const outside = mkdtempSync(path.join(tmpdir(), 'ws-search-out-'));
    try {
      writeFileSync(path.join(outside, 'secret.txt'), 'needle');
      symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
      symlinkSync(outside, path.join(root, 'linkdir'));
      symlinkSync(path.join(root, 'real'), path.join(root, 'alias'));
      symlinkSync(path.join(root, 'missing'), path.join(root, 'dangling.txt'));
      execFileSync('mkfifo', [path.join(root, 'pipe')]);
      const r = await search(query('needle'));
      expect(r.rel).toEqual(['alias/a.txt', 'link.txt', 'linkdir/secret.txt', 'real/a.txt']);
      expect(r.files.find((f) => f.relPath === 'linkdir/secret.txt')!.path).toBe(path.join(root, 'linkdir', 'secret.txt'));
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // ripgrep --follow 的循环检测:链接目标是当前目录自身或其祖先 → 不下钻(不无限遍历)
  it.skipIf(process.platform === 'win32')('链接回自身 / 祖先目录不会无限遍历:每个文件只经真实路径出现一次', async () => {
    write('a/b/x.txt', 'needle');
    symlinkSync(root, path.join(root, 'a', 'b', 'up'));
    symlinkSync('.', path.join(root, 'a', 'self'));
    symlinkSync('..', path.join(root, 'a', 'b', 'parent'));
    expect((await search(query('needle'))).rel).toEqual(['a/b/x.txt']);
  });

  // walkdir check_loop:目标已在遍历栈上即停 —— 互相指向的两个链接各走一圈
  it.skipIf(process.platform === 'win32')('互相指向的链接(a/l → b、b/l → a)各经一次后停住', async () => {
    write('a/x.txt', 'needle');
    write('b/y.txt', 'needle');
    symlinkSync(path.join(root, 'b'), path.join(root, 'a', 'l'));
    symlinkSync(path.join(root, 'a'), path.join(root, 'b', 'l'));
    expect((await search(query('needle'))).rel).toEqual(['a/l/y.txt', 'a/x.txt', 'b/l/x.txt', 'b/y.txt']);
  });

  // 第 142 轮:文件数上限时先搜完工作区自己的文件,链接到的目录只占剩余名额
  it.skipIf(process.platform === 'win32')('文件数上限:经链接到达的文件不挤掉工作区自身的文件', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'ws-search-out-'));
    try {
      for (let i = 0; i < 10; i += 1) writeFileSync(path.join(outside, `f${i}.txt`), 'needle');
      write('src/deep/real.txt', 'needle');
      symlinkSync(outside, path.join(root, 'aaa'));
      const { rel, summary } = await search(query('needle'), { maxFiles: 5 });
      expect(summary.filesLimitHit).toBe(true);
      expect(rel).toHaveLength(5);
      expect(rel).toContain('src/deep/real.txt');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('包含 / 排除的文件按相对路径过滤', async () => {
    write('src/a.ts', 'needle');
    write('src/a.test.ts', 'needle');
    write('docs/a.md', 'needle');
    expect((await search(query('needle', { include: 'src' }))).rel).toEqual(['src/a.test.ts', 'src/a.ts']);
    expect((await search(query('needle', { include: 'src', exclude: '*.test.ts' }))).rel).toEqual(['src/a.ts']);
    expect((await search(query('needle', { exclude: './docs' }))).rel).toEqual(['src/a.test.ts', 'src/a.ts']);
  });

  // VSCode queryBuilder.parseSearchPaths:`.ts` ≡ `*.ts`;工作区内的绝对路径 / `../<根名>/…` 按根解析;根外的不匹配
  it('包含 / 排除:扩展名简写与工作区内绝对路径', async () => {
    write('src/a.ts', 'needle');
    write('docs/a.md', 'needle');
    expect((await search(query('needle', { include: '.ts' }))).rel).toEqual(['src/a.ts']);
    expect((await search(query('needle', { exclude: '.md' }))).rel).toEqual(['src/a.ts']);
    expect((await search(query('needle', { include: path.join(root, 'docs') }))).rel).toEqual(['docs/a.md']);
    expect((await search(query('needle', { exclude: path.join(root, 'docs') }))).rel).toEqual(['src/a.ts']);
    expect((await search(query('needle', { include: `../${path.basename(root)}/src` }))).rel).toEqual(['src/a.ts']);
    expect((await search(query('needle', { include: path.join(tmpdir(), 'elsewhere') }))).rel).toEqual([]);
  });
});

// VSCode search.sortOrder: default(searchCompare.ts → comparePaths):逐级、同一目录的文件先于子目录;同一目录的结果相邻
describe('结果次序', () => {
  it('按相对路径逐级排序,同一目录的结果不被同名文件打散,与搜索编辑器一致', async () => {
    for (const rel of ['b/x.ts', 'a/y.ts', 'a/x.ts', 'z.ts', 'a/c/x.ts', 'b/a.ts', 'A.ts']) write(rel, 'needle');
    const { files } = await search(query('needle'));
    expect(files.map((f) => f.relPath)).toEqual(['A.ts', 'z.ts', 'a/x.ts', 'a/y.ts', 'a/c/x.ts', 'b/a.ts', 'b/x.ts']);
  });
});

// 第八十四轮审计 B:此前 > 1 MiB 的文件一律跳过。VSCode 交给 ripgrep 流式按行搜、无大小上限;这里上限取编辑器能打开的
// 64 MiB,> 1 MiB 的按块流式读、按完整行匹配(内存不随文件大小增长)。测试注入小上限,不建大文件。
describe('大文件流式搜索', () => {
  it('上限:64 MiB(= 编辑器 fs:read-file 上限,搜得到的都能打开);1 MiB 以内整读', () => {
    expect(SEARCH_MAX_FILE_BYTES).toBe(64 * 1024 * 1024);
    expect(SEARCH_WHOLE_READ_BYTES).toBe(1024 * 1024);
  });

  it('超过整读上限的文件照常搜到:行号跨块连续、列号 / 预览与整读一致,命中不因跨块边界丢失', async () => {
    const lines: string[] = [];
    for (let i = 1; i <= 300; i += 1) lines.push(i % 37 === 0 ? `line ${i} has needle here` : `line ${i} filler text`);
    const content = `${lines.join('\n')}\n`;
    expect(Buffer.byteLength(content)).toBeGreaterThan(STREAM_LIMITS.wholeReadBytes * 4);
    write('big.txt', content);
    const { files, summary } = await search(query('needle'), { fileLimits: STREAM_LIMITS });
    expect(summary.skippedLargeCount).toBe(0);
    const whole = await search(query('needle'));
    expect(files.map((f) => f.matches)).toEqual(whole.files.map((f) => f.matches));
    expect(files[0]!.matches.map((m) => m.line)).toEqual([37, 74, 111, 148, 185, 222, 259, 296]);
  });

  it('跨多块的长行、CRLF、多字节字符(块边界落在 UTF-8 序列中间)照常匹配', async () => {
    const longLine = `${'中'.repeat(400)}needle${'文'.repeat(400)}`;
    write('long.txt', `first\r\n${longLine}\r\nlast needle`);
    const { files } = await search(query('needle'), { fileLimits: SMALL_LIMITS });
    expect(files[0]!.matches.map((m) => [m.line, m.column])).toEqual([
      [2, 401],
      [3, 6],
    ]);
  });

  it('只用 \\r 换行、\\r\\n 被块边界切开的大文件:行号与整读一致(第 278 轮 B3)', async () => {
    const parts: string[] = [];
    for (let i = 1; i <= 120; i += 1) parts.push(`line ${String(i)} ${i % 25 === 0 ? 'needle' : 'filler text'}`, i % 3 === 0 ? '\r\n' : '\r');
    const content = parts.join('');
    expect(Buffer.byteLength(content)).toBeGreaterThan(SMALL_LIMITS.wholeReadBytes);
    write('cr.txt', content);
    const stream = await search(query('needle'), { fileLimits: STREAM_LIMITS });
    const whole = await search(query('needle'));
    expect(stream.files[0]!.matches.map((m) => [m.line, m.column])).toEqual([
      [25, 9],
      [50, 9],
      [75, 9],
      [100, 10],
    ]);
    expect(stream.files.map((f) => f.matches)).toEqual(whole.files.map((f) => f.matches));
  });

  it('带 BOM 的 UTF-16 大文件按 BOM 解码(BOM 不计入列号);后部出现 NUL / 非法 UTF-8 的大文件整文件跳过、不计入大文件', async () => {
    write('le.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${'x\n'.repeat(800)}needle\n`, 'utf16le')]));
    write('nul.txt', `needle\n${'y\n'.repeat(800)}\0`);
    write('bad8.txt', Buffer.concat([Buffer.from(`needle\n${'z\n'.repeat(800)}`), Buffer.from([0xff])]));
    const { files, summary } = await search(query('needle'), { fileLimits: SMALL_LIMITS });
    expect(files.map((f) => [f.relPath, f.matches[0]!.line, f.matches[0]!.column])).toEqual([['le.txt', 801, 1]]);
    expect(summary.skippedLargeCount).toBe(0);
  });

  it('命中数到每文件上限即停读并标记 truncated', async () => {
    write('many.txt', 'hit\n'.repeat(SEARCH_MAX_RESULTS_PER_FILE + 50));
    const { files } = await search(query('hit'), { fileLimits: STREAM_LIMITS });
    expect(files[0]!.matches).toHaveLength(SEARCH_MAX_RESULTS_PER_FILE);
    expect(files[0]!.truncated).toBe(true);
    expect(files[0]!.matches.at(-1)!.line).toBe(SEARCH_MAX_RESULTS_PER_FILE);
  });
});

describe('命中:行列与预览', () => {
  it('逐个命中一条结果;行 / 列 1 起(UTF-16);\\r\\n 不进预览', async () => {
    write('a.txt', 'first\r\n  foo bar foo\r\nFOO\n');
    const { files } = await search(query('foo'));
    expect(files).toHaveLength(1);
    expect(files[0]!.path).toBe(path.join(root, 'a.txt'));
    expect(files[0]!.matches.map((m) => [m.line, m.column, m.length])).toEqual([
      [2, 3, 3],
      [2, 11, 3],
      [3, 1, 3],
    ]);
    // 预览去行首空白,命中位置随之平移
    const m0 = files[0]!.matches[0]!;
    expect(m0.preview).toBe('foo bar foo');
    expect(m0.preview.slice(m0.previewStart, m0.previewStart + m0.previewLength)).toBe('foo');
    expect(files[0]!.matches[1]!.previewStart).toBe(8);
  });

  it('只用 \\r 换行的文件按 \\r 拆行(同编辑器 / VSCode TextModel),行列与预览与编辑器一致(第 278 轮 B3)', async () => {
    write('cr.txt', 'aaa\rbbb\rccc qzxneedle\rddd\r');
    const { files } = await search(query('qzxneedle'));
    expect(files[0]!.matches.map((m) => [m.line, m.column, m.preview])).toEqual([[3, 5, 'ccc qzxneedle']]);
    // 已打开编辑器的内存内容同一实现
    const q = query('qzxneedle');
    const mem = searchOpenEditors([{ filePath: path.join(root, 'cr.txt'), content: 'aaa\rbbb\rccc qzxneedle\rddd\r' }], root, q, buildSearchRegExp(q));
    expect(mem.files.map((f) => f.matches)).toEqual(files.map((f) => f.matches));
  });

  it('区分大小写 / 全词 / 正则', async () => {
    write('a.txt', 'Foo foo food\nab12 abc\n');
    const count = async (q: SearchQuery) => (await search(q)).files.flatMap((f) => f.matches).length;
    expect(await count(query('foo'))).toBe(3);
    expect(await count(query('foo', { matchCase: true }))).toBe(2);
    expect(await count(query('foo', { wholeWord: true }))).toBe(2);
    expect(await count(query('ab\\d+', { isRegex: true }))).toBe(1);
  });

  it('零长度命中跳过(如 ^、a*)', async () => {
    write('a.txt', 'xyz\naa\n');
    expect((await search(query('^', { isRegex: true }))).files).toEqual([]);
    expect((await search(query('a*', { isRegex: true }))).files.flatMap((f) => f.matches).map((m) => m.line)).toEqual([2]);
  });

  it('命中前过长截掉并加「…」;预览封顶', async () => {
    const lead = 'x'.repeat(300);
    write('a.txt', `${lead}needle${'y'.repeat(1000)}`);
    const m = (await search(query('needle'))).files[0]!.matches[0]!;
    expect(m.column).toBe(301);
    expect(m.preview.startsWith('…')).toBe(true);
    expect(m.preview.slice(m.previewStart, m.previewStart + m.previewLength)).toBe('needle');
    expect(m.previewStart).toBe(SEARCH_PREVIEW_LEAD + 1);
    expect(m.preview.length).toBeLessThanOrEqual(SEARCH_PREVIEW_MAX);
  });
});

describe('限额与分批', () => {
  it('每文件最多 1000 条(truncated);总计最多 20000 条(= VSCode search.maxResults 默认;limitHit,停止)', async () => {
    expect(SEARCH_MAX_RESULTS).toBe(20_000);
    const lines = `${'hit\n'.repeat(SEARCH_MAX_RESULTS_PER_FILE + 5)}`;
    const fileCount = SEARCH_MAX_RESULTS / SEARCH_MAX_RESULTS_PER_FILE + 2;
    for (let i = 0; i < fileCount; i += 1) write(`f${String(i).padStart(2, '0')}.txt`, lines);
    const { summary, files } = await search(query('hit'));
    expect(files.every((f) => f.matches.length <= SEARCH_MAX_RESULTS_PER_FILE)).toBe(true);
    expect(files[0]!.truncated).toBe(true);
    expect(files.flatMap((f) => f.matches)).toHaveLength(SEARCH_MAX_RESULTS);
    expect(summary).toEqual({ limitHit: true, filesLimitHit: false, skippedLargeCount: 0, skippedLargePaths: [], skippedUnreadableDirs: 0 });
  });

  it('文件数上限:只搜前 N 个文件并标记 filesLimitHit', async () => {
    for (let i = 0; i < 5; i += 1) write(`f${i}.txt`, 'hit');
    const { summary, files } = await search(query('hit'), { maxFiles: 3 });
    expect(files).toHaveLength(3);
    expect(summary).toEqual({ limitHit: false, filesLimitHit: true, skippedLargeCount: 0, skippedLargePaths: [], skippedUnreadableDirs: 0 });
  });

  // 正好 N 个文件:全部搜过,不报「只搜了一部分」(此前 >= 判定误报)
  it('文件数正好等于上限 → 不标 filesLimitHit', async () => {
    for (let i = 0; i < 3; i += 1) write(`f${i}.txt`, 'hit');
    const { summary, files } = await search(query('hit'), { maxFiles: 3 });
    expect(files).toHaveLength(3);
    expect(summary.filesLimitHit).toBe(false);
  });

  // FIFO / socket 列出但不占名额:此前按非目录项数判超限,删掉了一个真实文件并误报「只搜了一部分」
  it.skipIf(process.platform === 'win32')('有 FIFO 时文件数正好等于上限 → 两个文件都搜、不标 filesLimitHit', async () => {
    write('a.txt', 'hit');
    write('b.txt', 'hit');
    execFileSync('mkfifo', [path.join(root, 'zfifo')]);
    const { summary, rel } = await search(query('hit'), { maxFiles: 2 });
    expect(rel).toEqual(['a.txt', 'b.txt']);
    expect(summary.filesLimitHit).toBe(false);
  });

  // 第 149 轮:包含 / 排除在枚举时生效(VSCode 把 glob 交给 ripgrep 遍历时过滤),文件数上限只计范围内的文件
  it('文件数上限只计包含 / 排除范围内的文件:范围外的大目录不占名额', async () => {
    for (let i = 0; i < 6; i += 1) write(`aaa/f${i}.txt`, 'hit');
    write('src/x.ts', 'hit');
    write('src/y.code-search', 'hit');
    write('zzz/z.ts', 'hit');
    const inc = await search(query('hit', { include: 'src' }), { maxFiles: 2 });
    expect(inc.rel).toEqual(['src/x.ts']);
    expect(inc.summary.filesLimitHit).toBe(false);
    const exc = await search(query('hit', { exclude: 'aaa' }), { maxFiles: 2 });
    expect(exc.rel).toEqual(['src/x.ts', 'zzz/z.ts']);
    // `./` 相对根的排除、扩展名包含同样
    const rel = await search(query('hit', { include: '*.ts', exclude: './zzz' }), { maxFiles: 1 });
    expect(rel.rel).toEqual(['src/x.ts']);
    // 范围内正好 1 个文件:全部搜过,不是「只搜了一部分」
    expect(rel.summary.filesLimitHit).toBe(false);
    const two = await search(query('hit', { include: '*.ts' }), { maxFiles: 1 });
    expect(two.rel).toHaveLength(1);
    expect(two.summary.filesLimitHit).toBe(true);
  });

  it('分批推送:时间窗内攒批,结果按枚举顺序稳定', async () => {
    for (let i = 0; i < 30; i += 1) write(`d/f${String(i).padStart(2, '0')}.txt`, 'hit');
    let t = 0;
    const { batches, files } = await search(query('hit'), {
      // 每读一个文件时钟走 10ms → 50ms 窗口约 5 个文件一批
      now: () => (t += 10),
    });
    expect(batches.length).toBeGreaterThan(2);
    expect(files.map((f) => f.relPath)).toEqual(files.map((f) => f.relPath).slice().sort());
    expect(files).toHaveLength(30);
  });

  it('无命中:不推送空批,正常结束', async () => {
    write('a.txt', 'nothing');
    const { batches, summary } = await search(query('needle'));
    expect(batches).toEqual([]);
    expect(summary).toEqual({ limitHit: false, filesLimitHit: false, skippedLargeCount: 0, skippedLargePaths: [], skippedUnreadableDirs: 0 });
  });
});

// BDD 7:renderer 在已打开编辑器的内存内容上搜,须与 worker 同一口径(同一 matchSearchText)。
describe('已打开编辑器的内存搜索与磁盘搜索同口径', () => {
  it('同一内容、各种查询选项下,内存结果与 main 引擎结果逐条一致', async () => {
    const content = '  😀 Foo foo foobar\r\n\tlet x = foo(1) // FOO\n' + `${'a'.repeat(80)}foo${'b'.repeat(300)}\nfoo\n`;
    write('a.ts', content);
    const queries = [
      query('foo'),
      query('foo', { matchCase: true }),
      query('foo', { wholeWord: true }),
      query('fo+\\b', { isRegex: true }),
      query('^\\s*', { isRegex: true }),
    ];
    for (const q of queries) {
      const disk = (await search(q)).files;
      const mem = searchOpenEditors([{ filePath: path.join(root, 'a.ts'), content }], root, q, buildSearchRegExp(q)).files;
      expect(mem.map((f) => f.matches)).toEqual(disk.map((f) => f.matches));
    }
  });
});
