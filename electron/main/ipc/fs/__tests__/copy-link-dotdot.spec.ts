// BDD: explorer-transfer-integrity / 目标路径含「符号链接/..」时副本里改指的绝对链接不悬空(边界审计第 152 轮)
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { copyEntry } from '../move-copy';

// .native:Windows 上展开 8.3 短名(RUNNER~1),与实现取到的真实路径一致
const tmp = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'copy-link-dotdot-')));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('复制文件夹:源内绝对链接改指到副本', () => {
  it('目标写成 L/../copy(L 是指向更深目录的符号链接):副本里的链接应指向副本内的文件', async () => {
    const src = path.join(tmp, 'A');
    mkdirSync(path.join(src, 'sub'), { recursive: true });
    writeFileSync(path.join(src, 'sub', 'f.txt'), 'x');
    symlinkSync(path.join(src, 'sub', 'f.txt'), path.join(src, 'abs-link'));
    mkdirSync(path.join(tmp, 'deep', 'dir'), { recursive: true });
    symlinkSync(path.join(tmp, 'deep', 'dir'), path.join(tmp, 'L'));
    await copyEntry(src, `${tmp}/L/../copy`);
    // 系统把 L/.. 解析成 deep/:副本落在 deep/copy
    expect(realpathSync(path.join(tmp, 'deep', 'copy', 'abs-link'))).toBe(path.join(tmp, 'deep', 'copy', 'sub', 'f.txt'));
  });
});
