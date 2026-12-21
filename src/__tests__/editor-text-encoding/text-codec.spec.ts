// 主进程编码层 + fs:read-file / fs:write-file 字节级往返。行为见同目录 README。
import { readFile as readBytes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import iconv from 'iconv-lite';
import { describe, expect, it, vi } from 'vitest';
import { decodeTextFile, encodeTextFile } from '../../../electron/main/lib/text-codec';
import { encodingHasBom, isDecodableEncoding, TEXT_ENCODING_IDS, type TextEncodingId } from '../../../electron/shared/text-encoding';
import { setupTempDirs } from '../_helpers/tmp-dir';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}));

const tmp = setupTempDirs();
const bytes = (...b: number[]) => new Uint8Array(b);
const utf16le = (s: string) => new Uint8Array(Buffer.from(s, 'utf16le'));
const utf16be = (s: string) => {
  const le = Buffer.from(s, 'utf16le');
  for (let i = 0; i + 1 < le.length; i += 2) [le[i], le[i + 1]] = [le[i + 1]!, le[i]!];
  return new Uint8Array(le);
};
const concat = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const GBK_ZHONGWEN = bytes(0xd6, 0xd0, 0xce, 0xc4); // 「中文」
function encBytes(text: string, id: TextEncodingId): number[] {
  const r = encodeTextFile(text, id);
  if (!r.ok) throw new Error(`unencodable ${r.unencodable}`);
  return [...r.bytes];
}

async function tempFile(content: Uint8Array): Promise<string> {
  const d = await tmp.make('continuo-encoding-');
  const f = join(d, 'f.txt');
  await writeFile(f, content);
  return f;
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

describe('decodeTextFile:自动识别(VSCode detectEncodingFromBuffer)', () => {
  it('BOM:UTF-8 / UTF-16 LE / UTF-16 BE,文本不含 BOM', () => {
    expect(decodeTextFile(concat(bytes(0xef, 0xbb, 0xbf), new TextEncoder().encode('a中')))).toEqual({
      ok: true,
      text: 'a中',
      encoding: 'utf8bom',
    });
    expect(decodeTextFile(concat(bytes(0xff, 0xfe), utf16le('a中\r\n')))).toEqual({
      ok: true,
      text: 'a中\r\n',
      encoding: 'utf16le',
    });
    expect(decodeTextFile(concat(bytes(0xfe, 0xff), utf16be('a中')))).toEqual({ ok: true, text: 'a中', encoding: 'utf16be' });
  });

  it('无 BOM 的 UTF-16:0 字节规律(前 512 字节)', () => {
    expect(decodeTextFile(utf16le('hello'))).toMatchObject({ ok: true, text: 'hello', encoding: 'utf16le' });
    expect(decodeTextFile(utf16be('hello'))).toMatchObject({ ok: true, text: 'hello', encoding: 'utf16be' });
  });

  it('其它位置有 0 字节 → 二进制;合法 UTF-8 → utf8;像文本但非 UTF-8 → unknown-encoding', () => {
    expect(decodeTextFile(bytes(0x89, 0x50, 0x00, 0x00, 0x41))).toEqual({ ok: false, reason: 'binary' });
    expect(decodeTextFile(new TextEncoder().encode('héllo'))).toEqual({ ok: true, text: 'héllo', encoding: 'utf8' });
    expect(decodeTextFile(GBK_ZHONGWEN)).toEqual({ ok: false, reason: 'unknown-encoding' });
    expect(decodeTextFile(bytes())).toEqual({ ok: true, text: '', encoding: 'utf8' });
  });

  // 自动判定的编码不可逆(VSCode 带替换字符打开)→ 仍拒绝,但按 unknown-encoding 给出「选择编码打开」出路
  //(decode-failed 只留给用户指定的编码,否则无 BOM 的奇数字节 UTF-16 打不开也选不了编码)
  it('自动判定的编码不可逆(UTF-16 BOM / 0 字节规则 + 奇数字节、UTF-8 BOM + 非法序列)→ unknown-encoding', () => {
    expect(decodeTextFile(bytes(0xff, 0xfe, 0x41, 0x00, 0x42))).toEqual({ ok: false, reason: 'unknown-encoding' });
    expect(decodeTextFile(bytes(0x41, 0x00, 0x42, 0x00, 0x43))).toEqual({ ok: false, reason: 'unknown-encoding' });
    expect(decodeTextFile(bytes(0x00, 0x41, 0x00, 0x42, 0x00))).toEqual({ ok: false, reason: 'unknown-encoding' });
    expect(decodeTextFile(bytes(0xef, 0xbb, 0xbf, 0x61, 0xff))).toEqual({ ok: false, reason: 'unknown-encoding' });
  });

  it('UTF-8 BOM 不跳过 0 字节检测:前 512 字节含 NUL → 二进制(VSCode 只在 UTF-16 BOM 时跳过)', () => {
    expect(decodeTextFile(bytes(0xef, 0xbb, 0xbf, 0x61, 0x00, 0x62))).toEqual({ ok: false, reason: 'binary' });
    expect(decodeTextFile(concat(bytes(0xff, 0xfe), utf16le('a')))).toMatchObject({ ok: true, encoding: 'utf16le' });
  });
});

describe('decodeTextFile:指定编码(通过编码重新打开)', () => {
  it('GBK / Shift JIS / EUC-KR / Big5 / Windows-1252 / Latin-1 可逆解码', () => {
    expect(decodeTextFile(GBK_ZHONGWEN, 'gbk')).toEqual({ ok: true, text: '中文', encoding: 'gbk' });
    for (const [enc, text] of [
      ['shiftjis', '日本語テキスト'],
      ['eucjp', '日本語'],
      ['euckr', '한국어'],
      ['cp950', '繁體中文'],
      ['gb18030', '中文😀'],
      ['windows1252', 'café €'],
      ['iso88591', 'café ÿ'],
    ] as const) {
      expect(decodeTextFile(new Uint8Array(iconv.encode(text, enc)), enc)).toEqual({ ok: true, text, encoding: enc });
    }
  });

  it('不可逆(非法序列 / 未定义字节)→ decode-failed,不带替换字符打开', () => {
    expect(decodeTextFile(GBK_ZHONGWEN, 'utf8')).toEqual({ ok: false, reason: 'decode-failed' });
    expect(decodeTextFile(bytes(0x41, 0x81), 'windows1252')).toEqual({ ok: false, reason: 'decode-failed' });
    expect(decodeTextFile(bytes(0xd6), 'gbk')).toEqual({ ok: false, reason: 'decode-failed' });
  });

  it('指定 UTF-8 而文件带 UTF-8 BOM → utf8bom(VSCode getPreferredReadEncoding)', () => {
    expect(decodeTextFile(bytes(0xef, 0xbb, 0xbf, 0x61), 'utf8')).toEqual({ ok: true, text: 'a', encoding: 'utf8bom' });
  });

  // tab 记着 utf8bom(读时 / 保存前比对按它读)而外部删掉了 BOM:报磁盘上的实际编码 utf8,保存前比对才认出「磁盘已变」,
  // 不把 BOM 悄悄写回
  it('指定 UTF-8 with BOM 而文件没有 BOM → utf8(按磁盘实际)', () => {
    expect(decodeTextFile(bytes(0x61), 'utf8bom')).toEqual({ ok: true, text: 'a', encoding: 'utf8' });
    expect(decodeTextFile(bytes(0xef, 0xbb, 0xbf, 0x61), 'utf8bom')).toEqual({ ok: true, text: 'a', encoding: 'utf8bom' });
  });
});

describe('encodeTextFile:BOM 规则与无损校验', () => {
  it('utf16le / utf16be / utf8bom 带 BOM,其它不带', () => {
    expect(encBytes('a', 'utf16le')).toEqual([0xff, 0xfe, 0x61, 0x00]);
    expect(encBytes('a', 'utf16be')).toEqual([0xfe, 0xff, 0x00, 0x61]);
    expect(encBytes('a', 'utf8bom')).toEqual([0xef, 0xbb, 0xbf, 0x61]);
    expect(encBytes('a', 'utf8')).toEqual([0x61]);
    expect(encBytes('中文', 'gbk')).toEqual([...GBK_ZHONGWEN]);
    for (const id of TEXT_ENCODING_IDS) expect(encodingHasBom(id)).toBe(id === 'utf8bom' || id.startsWith('utf16'));
  });

  it('表示不了的字符 → 拒绝并给出第一个这样的字符(不静默写成 ?)', () => {
    expect(encodeTextFile('中文😀x', 'gbk')).toEqual({ ok: false, unencodable: '😀' });
    expect(encodeTextFile('price €', 'iso88591')).toEqual({ ok: false, unencodable: '€' });
    expect(encodeTextFile('中文😀', 'gb18030').ok).toBe(true);
  });

  // 主进程同步编码:此前从头逐码点各调一次 iconv,4M 字符末尾一个 emoji 约 4 秒(64 MB 上限约 1 分钟),整个应用卡住
  it('大文本末尾有表示不了的字符:很快报出(不逐码点从头往返)', () => {
    const text = '中'.repeat(10) + 'a'.repeat(4_000_000) + '😀b';
    const t = performance.now();
    expect(encodeTextFile(text, 'gbk')).toEqual({ ok: false, unencodable: '😀' });
    expect(performance.now() - t).toBeLessThan(1500);
  });

  // UTF-8 表示不了孤立代理码元(Buffer / TextEncoder 会静默写成 U+FFFD);UTF-16 原样保留(第 290 轮 B 组)
  it('孤立代理码元:UTF-8 / UTF-8 with BOM → 拒绝;配对的代理对照常;UTF-16 LE / BE 原样保留', () => {
    for (const id of ['utf8', 'utf8bom'] as const) {
      expect(encodeTextFile('A\uD800B\n', id)).toEqual({ ok: false, unencodable: '\uD800' });
      expect(encodeTextFile('A\uDC00', id)).toEqual({ ok: false, unencodable: '\uDC00' });
      expect(encodeTextFile('\uDC00\uD800', id)).toEqual({ ok: false, unencodable: '\uDC00' });
      expect(encodeTextFile('A😀\n', id).ok).toBe(true);
    }
    const lone = bytes(0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00, 0x0a, 0x00);
    expect(decodeTextFile(lone)).toEqual({ ok: true, text: 'A\uD800B\n', encoding: 'utf16le' });
    expect(encBytes('A\uD800B\n', 'utf16le')).toEqual([...lone]);
    expect(encBytes('A\uDC00', 'utf16be')).toEqual([0xfe, 0xff, 0x00, 0x41, 0xdc, 0x00]);
  });

  it('可解码的编码:解码 → 编码 往返逐字节一致', () => {
    const samples: Record<string, string> = { koi8r: 'Привет', windows1251: 'Привет', windows1250: 'Łódź', iso885915: '€uro' };
    for (const [enc, text] of Object.entries(samples)) {
      const id = enc as TextEncodingId;
      expect(isDecodableEncoding(id)).toBe(true);
      expect(decodeTextFile(new Uint8Array(encBytes(text, id)), id)).toEqual({ ok: true, text, encoding: id });
    }
    expect(isDecodableEncoding('utf8bom')).toBe(false);
  });
});

describe('fs:read-file / fs:write-file 字节级往返', () => {
  it('UTF-16 LE / BE 带 BOM:读出编码与文本,编辑后保存只改动编辑处', async () => {
    const { readFileHandler, writeFileHandler } = await import('../../../electron/main/ipc/fs.ipc');
    for (const [enc, bom, encode] of [
      ['utf16le', bytes(0xff, 0xfe), utf16le],
      ['utf16be', bytes(0xfe, 0xff), utf16be],
    ] as const) {
      const f = await tempFile(concat(bom, encode('line1\r\n中文\r\n')));
      const r = await readFileHandler({ path: f });
      expect(r).toEqual({ content: 'line1\r\n中文\r\n', encoding: enc });
      await writeFileHandler({ path: f, content: 'line1\r\n中文!\r\n', encoding: enc });
      expect([...(await readBytes(f))]).toEqual([...concat(bom, encode('line1\r\n中文!\r\n'))]);
    }
  });

  it('GBK:自动识别报 FS_UNKNOWN_ENCODING;指定 gbk 打开、保存字节正确', async () => {
    const { readFileHandler, writeFileHandler } = await import('../../../electron/main/ipc/fs.ipc');
    const f = await tempFile(concat(GBK_ZHONGWEN, bytes(0x0a)));
    expect(await codeOf(readFileHandler({ path: f }))).toBe('FS_UNKNOWN_ENCODING');
    expect(await readFileHandler({ path: f, encoding: 'gbk' })).toEqual({ content: '中文\n', encoding: 'gbk' });
    await writeFileHandler({ path: f, content: '中文测试\n', encoding: 'gbk' });
    expect([...(await readBytes(f))]).toEqual([...iconv.encode('中文测试\n', 'gbk')]);
  });

  it('以 GBK 保存 emoji → FS_UNENCODABLE,原文件逐字节不变', async () => {
    const { writeFileHandler } = await import('../../../electron/main/ipc/fs.ipc');
    const original = concat(GBK_ZHONGWEN, bytes(0x0a));
    const f = await tempFile(original);
    expect(await codeOf(writeFileHandler({ path: f, content: '中文😀\n', encoding: 'gbk' }))).toBe('FS_UNENCODABLE');
    expect([...(await readBytes(f))]).toEqual([...original]);
  });

  it('含孤立代理码元的 UTF-16 文件通过编码保存为 UTF-8 / UTF-8 with BOM → FS_UNENCODABLE,原文件逐字节不变', async () => {
    const { readFileHandler, writeFileHandler } = await import('../../../electron/main/ipc/fs.ipc');
    const original = bytes(0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00, 0x0a, 0x00);
    const f = await tempFile(original);
    const { content } = await readFileHandler({ path: f });
    for (const encoding of [undefined, 'utf8', 'utf8bom'] as const) {
      const input = { path: f, content, ...(encoding === undefined ? {} : { encoding }) };
      expect(await codeOf(writeFileHandler(input))).toBe('FS_UNENCODABLE');
      expect([...(await readBytes(f))]).toEqual([...original]);
    }
    await writeFileHandler({ path: f, content: `${content}C`, encoding: 'utf16le' });
    expect([...(await readBytes(f))]).toEqual([...original, 0x43, 0x00]);
  });

  it('UTF-8 BOM 文件:读出 utf8bom,保存写回 BOM;未知编码 id 被 schema 拒绝', async () => {
    const { readFileHandler, writeFileHandler, readFileInputSchema, writeFileInputSchema } = await import(
      '../../../electron/main/ipc/fs.ipc'
    );
    const f = await tempFile(bytes(0xef, 0xbb, 0xbf, 0x61));
    expect(await readFileHandler({ path: f })).toEqual({ content: 'a', encoding: 'utf8bom' });
    await writeFileHandler({ path: f, content: 'ab', encoding: 'utf8bom' });
    expect([...(await readBytes(f))]).toEqual([0xef, 0xbb, 0xbf, 0x61, 0x62]);
    expect(readFileInputSchema.safeParse({ path: f, encoding: 'ebcdic' }).success).toBe(false);
    expect(writeFileInputSchema.safeParse({ path: f, content: '', encoding: 'ebcdic' }).success).toBe(false);
  });

  // 第一百三十二轮 B 组:读取上限按磁盘字节(64 MiB),写入此前按 UTF-8 字节 —— GBK / UTF-16 的中日韩字 2 字节、UTF-8 3 字节,
  // 43–64 MiB 的这类文件能开不能存。写入改为按编码后的字节数判定(schema 只按 code unit 数挡明显超限:任何编码每个 code unit 至少 1 字节)。
  it('写入上限按编码后的字节:GBK 64 MiB 的中文可保存(UTF-8 字节超限也不拒);编码后超限 → FS_FILE_TOO_LARGE,文件不动', async () => {
    const { writeFileHandler, writeFileInputSchema } = await import('../../../electron/main/ipc/fs.ipc');
    const { MAX_WRITE_BYTES } = await import('../../../electron/shared/fs-limits');
    const gbkMax = '中'.repeat(MAX_WRITE_BYTES / 2);
    expect(writeFileInputSchema.safeParse({ path: '/x', content: gbkMax, encoding: 'gbk' }).success).toBe(true);
    // UTF-8 写回:中文 3 字节,code unit 数未超但编码后超 → 主进程按字节拒绝(带错误码,不写)
    const f = await tempFile(bytes(0x61));
    // 第一百三十三轮:code unit 数超限(纯 ASCII 超过 64 Mi 字符)此前被 schema 拦成 IPC_BAD_INPUT(提示「请求无效」);
    // 同样是「文件过大」→ 由 handler 判定 FS_FILE_TOO_LARGE,不写(不编码整段:按长度先挡)
    const asciiOver = 'x'.repeat(MAX_WRITE_BYTES + 1);
    for (const encoding of [undefined, 'gbk', 'utf16le'] as const) {
      const input = { path: f, content: asciiOver, ...(encoding && { encoding }) };
      expect(writeFileInputSchema.safeParse(input).success).toBe(true);
      expect(await codeOf(writeFileHandler(input))).toBe('FS_FILE_TOO_LARGE');
    }
    expect([...(await readBytes(f))]).toEqual([0x61]);
    const utf8Over = '中'.repeat(Math.floor(MAX_WRITE_BYTES / 3) + 1);
    expect(writeFileInputSchema.safeParse({ path: f, content: utf8Over }).success).toBe(true);
    expect(await codeOf(writeFileHandler({ path: f, content: utf8Over }))).toBe('FS_FILE_TOO_LARGE');
    expect([...(await readBytes(f))]).toEqual([0x61]);
  });

  it('二进制文件仍拒绝打开(FS_NOT_UTF8)', async () => {
    const { readFileHandler } = await import('../../../electron/main/ipc/fs.ipc');
    expect(await codeOf(readFileHandler({ path: await tempFile(bytes(0x00, 0x01, 0x00, 0x00, 0x7f, 0x45)) }))).toBe(
      'FS_NOT_UTF8',
    );
  });
});
