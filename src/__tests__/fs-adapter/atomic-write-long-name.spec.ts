// 文件名接近文件系统上限(255 字节)时也能保存:原子写的临时文件 `.<名>.continuo.tmp` 比原名长 14 字节,
// 此前名字超过 241 字节(约 80 个中文字符)时 tmp open 报 ENAMETOOLONG → FS_IO,新建 / 另存为 / 插件写入都存不了。
// 期望:文件系统能建的名字就能保存(tmp 名超长时改用由原名派生的短名，仍是固定名)。

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atomicWriteFile } from '../../../electron/main/ipc/fs/atomic-write';
import { setupTempDirs } from '../_helpers/tmp-dir';

const tmp = setupTempDirs();

describe('atomicWriteFile:接近上限的长文件名', () => {
  it.each([
    ['ASCII 250 字节', `${'a'.repeat(246)}.txt`],
    ['中文 81 字 = 247 字节', `${'中'.repeat(81)}.md`],
  ])('%s:新建与覆盖都成功,不留临时文件', async (_label, name) => {
    const dir = await tmp.make('continuo-longname-');
    const file = join(dir, name);
    await atomicWriteFile(file, 'one');
    expect(await readFile(file, 'utf8')).toBe('one');
    await atomicWriteFile(file, 'two');
    expect(await readFile(file, 'utf8')).toBe('two');
    expect(await readdir(dir)).toEqual([name]);
  });
});
