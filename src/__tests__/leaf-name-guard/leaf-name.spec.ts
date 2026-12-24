// 边界(E274,E268 收口):leaf 校验收口到 shared leafNameRejectReason/isValidLeafName,与 plugin-fs
// validateLeaf 同一最强规则集。补 Windows 危险名(:/ADS、保留设备名、尾随点/空格、NTFS 8.3、~)与 NFC。
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { renameEntry } from '../../../electron/main/ipc/fs/rename';
import { createDir, createFile } from '../../../electron/main/ipc/fs/create';
import {
  isValidLeafName,
  leafNameRejectReason,
  FS_NAME_MAX,
} from '../../../electron/shared/leaf-name';

describe('isValidLeafName(E274)', () => {
  it('合法名 → true', () => {
    expect(isValidLeafName('valid-file_name.txt')).toBe(true);
    expect(isValidLeafName('foo.bar-baz.json')).toBe(true);
    expect(isValidLeafName('用户文档.md')).toBe(true); // 非 ASCII 但 NFC、无危险字符
  });

  it.each([
    ['', '空'],
    ['.', '点'],
    ['..', '点点'],
    ['a/b', '正斜杠'],
    ['a\\b', '反斜杠'],
    ['PROGRA~1', 'NTFS 8.3'],
    ['a:b', '冒号 ADS'],
    ['CON', '保留名 CON'],
    ['con', '保留名 con(大小写不敏感)'],
    ['NUL.txt', '保留名 NUL.ext'],
    ['LPT1', '保留名 LPT1'],
    ['foo.', '尾随点'],
    ['foo ', '尾随空格'],
    ['café', '非 NFC(NFD)'],
  ])('拒非法 leaf %s(%s)', (bad) => {
    expect(isValidLeafName(bad)).toBe(false);
    expect(leafNameRejectReason(bad)).not.toBeNull();
  });

  // 边界审计第 100 轮:名字中间的 `~` / `..` 在各平台都合法(VSCode 都能建)—— Explorer / main fs 放行;
  // plugin-fs 写路径(strict)照旧拒
  it.each(['[...slug].tsx', 'a..b.txt', 'backup~', 'foo~bar', '~$doc.docx'])('名字里的 ~ / .. 子串合法:%s;strict 仍拒', (name) => {
    expect(isValidLeafName(name)).toBe(true);
    expect(leafNameRejectReason(name, true)).toMatch(/leaf contains (~|\.\.)/);
  });

  it('控制字符 / NUL → false', () => {
    expect(isValidLeafName('a\x01b')).toBe(false);
    expect(isValidLeafName('a\x00b')).toBe(false);
  });

  it('非 string → false', () => {
    expect(isValidLeafName(null)).toBe(false);
    expect(isValidLeafName(42 as unknown)).toBe(false);
  });

  it('reason 文案与原 validateLeaf 一致(契约保持)', () => {
    expect(leafNameRejectReason('')).toBe('empty leaf');
    expect(leafNameRejectReason('.')).toBe('leaf is "."');
    expect(leafNameRejectReason('a:b')).toContain('Windows ADS');
    expect(leafNameRejectReason('CON')).toContain('Windows reserved');
    expect(leafNameRejectReason('foo.')).toContain('trailing dot or space');
    expect(leafNameRejectReason('café')).toContain('not NFC-normalized');
  });

  it('Windows/NTFS 危险名检测走字符扫描,不调用 RegExp.test', () => {
    const testSpy = vi.spyOn(RegExp.prototype, 'test');
    try {
      expect(leafNameRejectReason('CON.txt')).toBe(
        'leaf is Windows reserved device name',
      );
      expect(leafNameRejectReason('COM1.log')).toBe(
        'leaf is Windows reserved device name',
      );
      expect(leafNameRejectReason('LPT9')).toBe(
        'leaf is Windows reserved device name',
      );
      expect(leafNameRejectReason('PROGRA~1')).toBe(
        'leaf matches NTFS 8.3 short-name pattern',
      );
      expect(leafNameRejectReason('COM0')).toBeNull();
      expect(testSpy).not.toHaveBeenCalled();
    } finally {
      testSpy.mockRestore();
    }
  });

  it('FS_NAME_MAX 截断常量存在(drop failed.name 显示用)', () => {
    expect(FS_NAME_MAX).toBe(255);
  });
});

// 第 311 轮:Explorer 在 renderer 侧把用户输入 / 拖入的目标名转 NFC 后再提交;main 端仍 fail-closed 拒非 NFC
//(E274 可移植性 / 防同名混淆意图不变),NFD 原名 → 同形 NFC 名的改名按「改名到自身」放行(同大小写改名)。
describe('E274 main 端:非 NFC 名仍拒绝', () => {
  const NFD = 'café.md';
  const NFC = 'café.md';
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'leaf-nfc-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);

  it('renameEntry / createFile / createDir 收到 NFD 名 → FS_BAD_NAME', async () => {
    await writeFile(path.join(dir, 'a.txt'), 'A');
    expect(await codeOf(renameEntry(path.join(dir, 'a.txt'), NFD))).toBe('FS_BAD_NAME');
    expect(await codeOf(createFile(dir, NFD))).toBe('FS_BAD_NAME');
    expect(await codeOf(createDir(dir, `sub/${NFD}`))).toBe('FS_BAD_NAME');
  });

  it('磁盘 NFD 原名 → 加后缀的 NFC 名:改名成功', async () => {
    await writeFile(path.join(dir, NFD), 'A');
    const out = await renameEntry(path.join(dir, NFD), `${NFC}.bak`);
    expect(path.basename(out)).toBe(`${NFC}.bak`);
  });

  it('磁盘 NFD 原名 → 同形 NFC 名:不报已存在(规范化不敏感盘上是改名到自身)', async () => {
    await writeFile(path.join(dir, NFD), 'A');
    expect(await codeOf(renameEntry(path.join(dir, NFD), NFC))).toBe('ok');
  });
});

// 收口接线守卫:plugin-fs 写路径 validateLeaf 必须委托共享 leafNameRejectReason(消漂移防回归)。
describe('E274 收口接线守卫:path-resolve.helper validateLeaf 委托共享 helper', () => {
  it('path-resolve.helper.ts 调用 leafNameRejectReason', () => {
    const p = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../electron/main/services/path-resolve.helper.ts',
    );
    const src = readFileSync(p, 'utf-8');
    // strict:插件给的名字另拒 `~` 与 `..` 子串
    expect(src).toContain('leafNameRejectReason(leaf, true)');
  });
});
