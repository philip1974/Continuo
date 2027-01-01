// BDD: explorer-transfer-integrity / 文件夹复制到自身内部:目标路径里不存在的段、`..` 与符号链接的各种组合按系统实际落点判定(边界审计第 149 轮)
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm as realRm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../../../shared/error-codes';

// 自嵌套兜底:目标深度超过 tmp 之下 8 级即中止(守卫失效时 fs.cp 会一路复制到路径超长)
let depthLimit = 0;
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const cp: typeof actual.cp = (src, dest, opts) =>
    actual.cp(src, dest, {
      ...opts,
      filter: async (s, d) => {
        if (d.split(path.sep).length > depthLimit) throw new Error('R149A_DEPTH_GUARD');
        return (await opts?.filter?.(s, d)) ?? true;
      },
    });
  return { ...actual, cp };
});
const { copyEntry } = await import('../move-copy');

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'co-into-self-')));
  depthLimit = tmp.split(path.sep).length + 8;
  await mkdir(path.join(tmp, 'A', 'sub'), { recursive: true });
  await mkdir(path.join(tmp, 'B'));
  await writeFile(path.join(tmp, 'A', 'f.txt'), 'x');
  await symlink(path.join(tmp, 'A', 'sub'), path.join(tmp, 'L'));
});
afterEach(async () => {
  await realRm(tmp, { recursive: true, force: true });
});

const A = (): string => path.join(tmp, 'A');
const intoSelf = { code: ERROR_CODES.FS_MOVE_INTO_SELF };

describe('正常路径不被误伤', () => {
  it.each([
    ['B/x/../new/A', 'B/new/A'],
    ['./B/./A', 'B/A'],
    ['B//A', 'B/A'],
    ['B/A/', 'B/A'],
    ['B/n1/n2/A', 'B/n1/n2/A'],
    ['A/../B/A', 'B/A'],
  ])('复制 A 到 %s → 成功,落在 %s', async (dest, landed) => {
    await copyEntry(A(), `${tmp}/${dest}`);
    expect(existsSync(path.join(tmp, landed, 'f.txt'))).toBe(true);
    expect(readdirSync(A()).sort()).toEqual(['f.txt', 'sub']);
  });

  it.each(['B/..', 'L/..', 'A/.', 'A/sub/../../A'])('复制 A 到已存在的 %s → 报错,A 不变', async (dest) => {
    await expect(copyEntry(A(), `${tmp}/${dest}`)).rejects.toMatchObject({ code: expect.stringMatching(/^FS_/) });
    expect(readdirSync(A()).sort()).toEqual(['f.txt', 'sub']);
  });
});

describe('落点在源内的各写法都拒绝,A 内不留东西', () => {
  it.each([
    'L/../new/A',
    'L/new/../../outside/A',
    'L//new/A',
    'L/./new/A',
    'A/sub/../new/A',
    // 不存在的段 + `..` 在符号链接之前:系统(mkdir -p)先建出 nope,再按链接解析后面各段
    'nope/../L/new/A',
    'nope/../L/../new/A',
    'B/nope/../../L/new/A',
  ])('复制 A 到 %s → FS_MOVE_INTO_SELF', async (dest) => {
    await expect(copyEntry(A(), `${tmp}/${dest}`)).rejects.toMatchObject(intoSelf);
    expect(readdirSync(A()).sort()).toEqual(['f.txt', 'sub']);
    expect(readdirSync(path.join(tmp, 'A', 'sub'))).toEqual([]);
  });
});

describe('向上走到根终止', () => {
  // 靠根目录不可写让复制失败:Windows runner 上 \nonexistent-yy 落在可写的当前盘根,复制照常成功
  it.skipIf(process.platform === 'win32')('/不存在/../x/A:不死循环,结构化失败', async () => {
    await expect(copyEntry(A(), '/nonexistent-zz/../nonexistent-yy/A')).rejects.toMatchObject({
      code: expect.stringMatching(/^FS_/),
    });
  }, 5000);
});
