// @vitest-environment node
// BDD: save-in-place / 原地保存失败且回滚写不回原内容(FS_SAVE_ORIGINAL_DAMAGED)时,恢复副本的文件名不得超过文件系统单个名字上限。
// 注:主进程 fs 规范(同目录 save-in-place-*.spec.ts)都跑在 node 环境;jsdom 下 node:fs/promises 的 vi.mock 不作用于被测模块,故首行用 node。
// 场景:Linux ext4 等卷单个文件名上限 255 字节(NAME_MAX,按 UTF-8 字节计;同文件 tmpNameFor 已按字节处理)。原文件名 80 个汉字(240 字节)
// 合法;恢复副本名 `<24 字符时间戳>-<原名后 100 个 UTF-16 码元>` 只按码元截断,多字节名得 265 字节 → 两个候选目录都 ENAMETOOLONG,
// 用户拿不到恢复副本(原文件可能已损坏)。期望:副本名按字节截到上限内,仍写出完整原内容副本并给出 recoveryPath。
// VSCode 依据:VSCode 原地写不做回滚副本(这里是 Continuo 更严的数据安全保证),保证本身必须对任何合法文件名成立。
// 被测:electron/main/ipc/fs/atomic-write.ts writeRecoveryCopy。(边界审计第 365 轮)
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { setupTempDirs } from '../_helpers/tmp-dir';

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null, fromId: () => null },
  dialog: {},
  shell: {},
}));

const NAME_MAX_BYTES = 255;
const ENOSPC = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });

const inject = vi.hoisted(() => ({ target: '', syncFailed: false }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    statfs: vi.fn(async () => ({ type: 0, bsize: 4096, blocks: 1e9, bfree: 1e9, bavail: 1e9, files: 0, ffree: 0 })),
    open: vi.fn(async (...args: Parameters<typeof real.open>) => {
      // 模拟 ext4 的 NAME_MAX:单个名字超过 255 字节 → ENAMETOOLONG(macOS APFS 按字符计,本机不会触发)
      if (Buffer.byteLength(basename(String(args[0])), 'utf8') > NAME_MAX_BYTES) {
        throw Object.assign(new Error('ENAMETOOLONG: name too long'), { code: 'ENAMETOOLONG' });
      }
      const fh = await real.open(...args);
      if (String(args[0]) !== inject.target) return fh;
      const realWrite = fh.write.bind(fh) as (...a: unknown[]) => Promise<{ bytesWritten: number }>;
      // 覆盖写成功,随后 fsync ENOSPC;回滚时写不回原内容 → 读回仍是新内容
      (fh as unknown as { write: unknown }).write = async (...a: unknown[]) => {
        if (inject.syncFailed) throw ENOSPC();
        return realWrite(...a);
      };
      fh.sync = async () => {
        inject.syncFailed = true;
        throw ENOSPC();
      };
      return fh;
    }),
  };
});

const { atomicWriteFile, setSaveRecoveryDir } = await import('../../../electron/main/ipc/fs/atomic-write');

const tmp = setupTempDirs();
let recoveryDir = '';
beforeEach(async () => {
  recoveryDir = join(await tmp.make('continuo-recovery-'), 'save-recovery');
  setSaveRecoveryDir(recoveryDir);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  inject.target = '';
  inject.syncFailed = false;
  vi.restoreAllMocks();
});

const ORIGINAL = Array.from({ length: 50 }, (_, i) => `line ${i} some source code here;\n`).join('');
const EDITED = ORIGINAL.replace('line 5 some source code here;\n', '');

describe('原地保存失败且原文件可能已损坏时的恢复副本', () => {
  it('原文件名是 80 个汉字(240 字节,合法):仍写出完整原内容的恢复副本', async () => {
    const name = `${'中'.repeat(78)}.md`;
    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(NAME_MAX_BYTES);
    const f = join(await tmp.make('continuo-long-name-'), name);
    await writeFile(f, ORIGINAL);
    inject.target = f;
    const err = await atomicWriteFile(f, EDITED).then(
      () => {
        throw new Error('expected save to fail');
      },
      (e: unknown) => e as { code?: string; details?: { recoveryPath?: string } },
    );
    expect(err.code).toBe(ERROR_CODES.FS_SAVE_ORIGINAL_DAMAGED);
    expect(err.details?.recoveryPath).toBeTruthy();
    const recovery = err.details!.recoveryPath!;
    expect(Buffer.byteLength(basename(recovery), 'utf8')).toBeLessThanOrEqual(NAME_MAX_BYTES);
    expect((await readFile(recovery)).equals(Buffer.from(ORIGINAL))).toBe(true);
  });
});
