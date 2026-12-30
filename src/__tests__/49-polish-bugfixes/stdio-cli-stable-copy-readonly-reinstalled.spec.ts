// @vitest-environment jsdom
// BDD: 49-polish-bugfixes / userData/bin 下 Continuo 自己维护的 stdio CLI 稳定副本(continuo-mcp-stdio.mjs)权限不是 0700(如被备份恢复 / 工具改成 0500)
// 时,启动照旧按「内容或权限不一致即重写」原子替换成 0700 的新版本,不因旧副本缺写位而 EACCES 失败 —— 否则每次启动都装不上,
//「claude mcp add」命令永久不可用,升级后旧版 CLI 一直留着。只读拒写只针对用户锁住的设置类文件;应用自管的可执行副本由所在目录权限决定能否替换
//(VSCode 安装 CLI 也是整体替换,不看旧文件写位)。(边界审计第 371 轮)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureStableStdioCli } from '../../../electron/main/services/mcp-stdio-cli-install';

const canTestReadonly = process.platform !== 'win32' && process.getuid?.() !== 0;

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stdio-cli-readonly-'));
});
afterEach(async () => {
  await fs.chmod(path.join(dir, 'bin', 'continuo-mcp-stdio.mjs'), 0o700).catch(() => undefined);
  await fs.rm(dir, { recursive: true, force: true });
});

describe('stdio CLI 稳定副本缺写位', () => {
  it.skipIf(!canTestReadonly)('旧副本 0500 → 替换成新内容、0700', async () => {
    const source = path.join(dir, 'continuo-mcp-stdio.mjs');
    await fs.writeFile(source, '#!/usr/bin/env node\n// v2\n');
    const target = path.join(dir, 'bin', 'continuo-mcp-stdio.mjs');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, '#!/usr/bin/env node\n// v1\n');
    await fs.chmod(target, 0o500);

    await expect(ensureStableStdioCli(source, dir)).resolves.toBe(target);

    expect(await fs.readFile(target, 'utf8')).toBe('#!/usr/bin/env node\n// v2\n');
    expect((await fs.stat(target)).mode & 0o777).toBe(0o700);
  });
});
